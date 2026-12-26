import type { FutureOptions } from "@gtkx/config";
import type { ControlledProp } from "@gtkx/config/elements";
import { sanitizeIdentifier, sanitizeTypeIdentifier, sortStrings, sortStringsBy } from "@gtkx/utils";
import { resolve } from "node:path";
import type { GirClass } from "../gir/class.js";
import type { GirFunction } from "../gir/function.js";
import type { GirRecord } from "../gir/record.js";
import { isEmittableAlias } from "../analysis/alias-admission.js";
import { isAdmittedRecord } from "../analysis/record-admission.js";
import { ancestorChain } from "../gir/ancestry.js";
import { isSupportedCallback } from "../analysis/callback-shape.js";
import { computeGiFingerprint, type GiFingerprint, type GiInputs, isGiFingerprintFresh } from "../fingerprint.js";
import { isEmittableEntity } from "../gir/emittable.js";
import { externalPackageFor } from "../gir/external-namespaces.js";
import { Library } from "../gir/library.js";
import { type GirNamespace, namespaceDirectory } from "../gir/namespace.js";
import { callableDescription } from "../store/gi/callable-doc.js";
import { dedupeCallables, matchStaticFinishFunction } from "../store/gi/callables.js";
import { isEmittableConstant } from "../store/gi/constant.js";
import { docLinksFor, elementDocLinksFor } from "../store/gi/doc-links.js";
import { isEmittableNamespaceFunction, namespaceFunctionExportName } from "../store/gi/function.js";
import { setAcceptedChildTypes } from "../store/jsx/accepted-child-types.js";
import { type ElementProps, setElementProps } from "../store/jsx/element-prop-imports.js";
import { lazyOmittedProps, setLazyElements } from "../store/jsx/element-prop-types.js";
import { isMountableElement } from "../store/jsx/generated-elements.js";
import { buildGirIndex } from "../store/jsx/gir-index.js";
import {
    collectIntrinsicElementClasses,
    type GlibNamedClass,
    implementedInterfaces,
} from "../store/jsx/intrinsic-elements.js";
import { type OmittedProps, setOmittedProps } from "../store/jsx/omitted-props.js";
import { setControlledProps } from "../store/jsx/props.js";
import { bindingTypesFor } from "./binding-types.js";
import { type ElementPageContext, renderElementPage } from "./element-page.js";
import { createPropsCatalog, type PropsCatalog } from "./handwritten-props.js";
import { overrideExports } from "./override-exports.js";
import { type OverrideMembers, overrideMembers } from "./override-members.js";
import { hasFreshPropsDependencies } from "./props-dependencies.js";
import { freshDeclarationDir } from "./props-program.js";
import { docsSignatureContext, firstSentence, namespaceOrder, type SectionMember } from "./render.js";
import {
    type GiSymbolEntry,
    type MemberSection,
    memberSections,
    type DeclaredSymbolEntry,
    entryIdentifiers,
    renderMemberPage,
    renderDeclarationPage,
    renderSymbolPage,
    type SymbolPageOptions,
} from "./symbol-page.js";

/** What to index and the element config the rendered pages reflect. */
type ApiReferenceOptions = {
    resolveFrom?: string;
    /** GIR library identifiers to load, such as `"Adw-1"`; their dependencies are pulled in too. */
    libraries: string[];
    /** Directories to search for `.gir` files. */
    girPath: string[];
    /** Base props interfaces per element, as read by `readBuiltinElements`; without it pages miss them. */
    props?: ElementProps;
    /** GObject properties the project omits from generated props; without it pages show props that do not exist. */
    omittedProps?: OmittedProps;
    acceptedChildTypes?: Record<string, string[]>;
    /** Elements their parent container creates; without it their pages show construct-only props they reject. */
    lazyElements?: string[];
    /** Props that hold state the user edits, keyed by GLib type name; without it pages miss their `default*` props. */
    controlledProps?: Record<string, Record<string, ControlledProp>>;
    /**
     * The project's `future` flags. Those that change the generated bindings apply to the pages:
     * `v3SignalHandlerArguments`, `v3InterfaceMethodPrecedence`, `v3NullArrayReturns`, `v3NullableGetters`,
     * `v3WiderPropTypes`, `v3NullableReturns`, `v3ExactOutputTypes`, `v3ExactPropTypes`, `v3AsyncVfuncs`,
     * `v3ExactHandlerTypes` and `v3ProvidedObjectErrors`.
     */
    future?: FutureOptions | undefined;
};

/** Narrows an `ApiReference.symbols` enumeration. */
type ApiSymbolQuery = {
    /** GIR namespace to keep, matched case-insensitively; every namespace when omitted. */
    namespace?: string;
    /** Symbol kinds to keep; every kind when omitted. */
    kinds?: ApiSymbolKind[];
};

/** What an indexed symbol is: one of the GIR symbol kinds, or a JSX element. */
type ApiSymbolKind =
    | "alias"
    | "callback"
    | "class"
    | "constant"
    | "element"
    | "enum"
    | "function"
    | "interface"
    | "record";

/**
 * What an indexed member of a class, interface, record or enum is, after the section of its owner's page that
 * documents it: `vfunc` is a virtual method a subclass overrides, and `value` is a member of an enum.
 */
type ApiMemberKind = "constructor" | "field" | "method" | "property" | "signal" | "staticMethod" | "value" | "vfunc";

/** An indexed symbol or member, without its reference page. */
type ApiSymbol = {
    /** GIR namespace declaring the symbol, such as `"Adw"`. */
    namespace: string;
    /**
     * Name within the namespace: an element's GLib type name, or `Owner.member` for a member, such as
     * `"File.replaceContentsAsync"`.
     */
    name: string;
    /** Kind the reference groups and filters the symbol by, `"element"` for a JSX tag. */
    kind: ApiSymbolKind | ApiMemberKind;
    /**
     * First sentence of the symbol's documentation, elided past 220 characters and empty when it has none: its GIR
     * documentation, or the JSDoc of a name or member the overrides declare.
     */
    summary: string;
};

/** How much of one namespace the reference indexes. */
type ApiNamespaceSummary = {
    /** GIR namespace name, such as `"Adw"`. */
    name: string;
    /** The `@gtkx/gi` subpath the namespace's symbols are imported from. */
    importPath: string;
    /** How many symbols other than JSX elements the namespace contributes. */
    symbols: number;
    /** How many JSX elements the namespace contributes. */
    elements: number;
};

/** What an `ApiReference.lookup` found: a rendered page, several candidates for the name, or nothing. */
type ApiLookupResult =
    | {
          /** Discriminant selecting the variant. */
          outcome: "page";
          /** Index entry for the symbol or member the query resolved to. */
          symbol: ApiSymbol;
          /** The symbol's complete reference page, or a member's section of its owner's page, as Markdown. */
          markdown: string;
      }
    | {
          /** Discriminant selecting the variant. */
          outcome: "ambiguous";
          /** Every symbol the name answers to, to be narrowed by namespace or kind. */
          candidates: ApiSymbol[];
      }
    | {
          /** Discriminant selecting the variant. */
          outcome: "notFound";
      };

/** A fuzzy search over indexed symbol and member names. */
type ApiSearchOptions = {
    /**
     * Text matched case-insensitively against each symbol's name and its qualified `Namespace.Name` form,
     * and against each member's name; a query containing a dot also matches `Owner.member`,
     * `Namespace.Owner.member`, and `Element.member` for the JSX element of a class.
     */
    query: string;
    /** GIR namespace to keep, matched case-insensitively; every namespace when omitted. */
    namespace?: string;
    /** Symbol and member kinds to keep; every kind when omitted. */
    kinds?: (ApiSymbolKind | ApiMemberKind)[];
    /** Maximum number of results, 20 by default. */
    limit?: number;
};

type ElementEntry = {
    kind: "element";
    namespace: GirNamespace;
    name: string;
    doc: string | undefined;
    element: GlibNamedClass;
};

type SymbolEntry = GiSymbolEntry | ElementEntry | DeclaredSymbolEntry;

type MemberOwnerEntry = Extract<GiSymbolEntry, { kind: "class" | "enum" | "interface" | "record" }>;
type ClassOwnerEntry = Extract<MemberOwnerEntry, { kind: "class" | "interface" }>;
type BindingTypeOwnerEntry = Extract<MemberOwnerEntry, { kind: "class" | "interface" | "record" }>;

type MemberEntry = {
    kind: ApiMemberKind;
    owner: MemberOwnerEntry;
    name: string;
    summary: string;
    lowerName: string;
    lowerQualified: string[];
};

type ScoredItem = {
    score: number;
    isMember: boolean;
    name: string;
    namespace: string;
    kind: ApiSymbolKind | ApiMemberKind;
    symbol: () => ApiSymbol;
};

type MemberMatch = {
    owner: MemberOwnerEntry;
    section: MemberSection;
    member: SectionMember;
    requestedOwner: string | undefined;
};

/** Every kind the reference indexes, in the order a namespace overview groups its symbols. */
const API_SYMBOL_KINDS: ApiSymbolKind[] = [
    "element",
    "class",
    "interface",
    "record",
    "enum",
    "callback",
    "alias",
    "function",
    "constant",
];

const KIND_SECTION_TITLES: Record<ApiSymbolKind, string> = {
    element: "JSX elements",
    class: "Classes",
    interface: "Interfaces",
    record: "Records",
    enum: "Enums",
    callback: "Callbacks",
    alias: "Aliases",
    function: "Functions",
    constant: "Constants",
};

/** Every kind of class, interface, record and enum member the reference indexes, in page order. */
const API_MEMBER_KINDS: ApiMemberKind[] = [
    "value",
    "constructor",
    "staticMethod",
    "property",
    "signal",
    "method",
    "field",
    "vfunc",
];

const MEMBER_KIND_SET: ReadonlySet<string> = new Set(API_MEMBER_KINDS);

const DEFAULT_SEARCH_LIMIT = 20;

/**
 * A qualified query naming the type-only `$` export of a class, interface or record, such as `Gtk.$Button`, captured
 * up to the `$`.
 */
const TYPE_ONLY_EXPORT_QUERY = /^([^.]+\.)\$(?=[^.]+$)/;

/** The kinds of symbol whose generated module also exports it as a type named with a leading `$`. */
const TYPE_ONLY_EXPORT_KINDS: ReadonlySet<string> = new Set(["class", "interface", "record"]);

const isApiMemberKind = (kind: ApiSymbolKind | ApiMemberKind): kind is ApiMemberKind => MEMBER_KIND_SET.has(kind);

const isDeclaredEntry = (entry: SymbolEntry): entry is DeclaredSymbolEntry => "declaration" in entry;

const qualifiedKey = (entry: SymbolEntry): string => `${entry.namespace.name}.${entry.name}`.toLowerCase();

const isClassOwner = (entry: SymbolEntry): entry is ClassOwnerEntry =>
    entry.kind === "class" || entry.kind === "interface";

const isMemberOwner = (entry: SymbolEntry): entry is MemberOwnerEntry =>
    isClassOwner(entry) || entry.kind === "enum" || entry.kind === "record";

const isBindingTypeOwner = (entry: SymbolEntry): entry is BindingTypeOwnerEntry =>
    isClassOwner(entry) || entry.kind === "record";

const memberKey = (name: string): string => name.replaceAll(/[-_]/g, "").toLowerCase();

const compareNames = (a: string, b: string): number => {
    if (a < b) {
        return -1;
    }

    return a > b ? 1 : 0;
};

type KindSet = ReadonlySet<ApiSymbolKind | ApiMemberKind>;

const symbolKindSet = (kinds: (ApiSymbolKind | ApiMemberKind)[] | undefined): KindSet | undefined =>
    kinds === undefined ? undefined : new Set(kinds);

const isQueriedEntry = (
    entry: { kind: ApiSymbolKind | ApiMemberKind; namespace: GirNamespace },
    namespaceFilter: string | undefined,
    kinds: KindSet | undefined,
): boolean => {
    if (namespaceFilter !== undefined && entry.namespace.name.toLowerCase() !== namespaceFilter) {
        return false;
    }

    return kinds === undefined || kinds.has(entry.kind);
};

const compareApiSymbols = (a: ApiSymbol, b: ApiSymbol): number => {
    const byNamespace = namespaceOrder(a.namespace).localeCompare(namespaceOrder(b.namespace));

    return byNamespace === 0 ? a.name.localeCompare(b.name) : byNamespace;
};

/**
 * Loads the GIR data for the given libraries and indexes every symbol and JSX element in it, together with the
 * names a namespace's overrides add to its `@gtkx/gi` module, such as `GObject.TYPE_STRING`, and the members they add
 * to its classes or redeclare, such as `GLib.Variant.deepUnpack`. The result is a read-only view: it generates no
 * store and needs none, so a tool can explore the bindings a project would get without running codegen.
 *
 * @param options Which libraries to index, where to find them, and the project's element config.
 * @returns The indexed reference.
 */
const loadApiReference = (options: ApiReferenceOptions): ApiReference => new ApiReference(options);

const functionEntry = (
    namespace: GirNamespace,
    docsContext: ReturnType<typeof docsSignatureContext>,
    fn: GirFunction,
): GiSymbolEntry | undefined => {
    if (!isEmittableNamespaceFunction(docsContext, fn)) {
        return undefined;
    }

    const cIdentifier = fn.cIdentifier;

    if (cIdentifier === undefined) {
        return undefined;
    }

    const name = namespaceFunctionExportName(cIdentifier, fn.name, namespace.cSymbolPrefixes);

    const finishFn = matchStaticFinishFunction(docsContext, fn, namespace.functions);

    return { kind: "function", namespace, name, doc: callableDescription(fn, finishFn), fn };
};

const classEntry = (namespace: GirNamespace, klass: GirClass): GiSymbolEntry | undefined => {
    if (!isEmittableEntity(klass)) {
        return undefined;
    }

    const kind = klass.isInterface ? "interface" : "class";

    return { kind, namespace, name: sanitizeTypeIdentifier(klass.name), doc: klass.doc, klass };
};

const classEntries = (namespace: GirNamespace): GiSymbolEntry[] => {
    const entries: GiSymbolEntry[] = [];

    for (const klass of [...namespace.classes, ...namespace.interfaces]) {
        const entry = classEntry(namespace, klass);

        if (entry !== undefined) {
            entries.push(entry);
        }
    }

    return entries;
};

const recordEntry = (library: Library, namespace: GirNamespace, record: GirRecord): GiSymbolEntry | undefined => {
    if (!isEmittableEntity(record) || !isAdmittedRecord(library, record)) {
        return undefined;
    }

    return { kind: "record", namespace, name: sanitizeTypeIdentifier(record.name), doc: record.doc, record };
};

const recordEntries = (namespace: GirNamespace, library: Library): GiSymbolEntry[] => {
    const entries: GiSymbolEntry[] = [];

    for (const record of namespace.records) {
        const entry = recordEntry(library, namespace, record);

        if (entry !== undefined) {
            entries.push(entry);
        }
    }

    return entries;
};

const valueEntries = (namespace: GirNamespace, library: Library): GiSymbolEntry[] => [
    ...namespace.enums
        .filter((enumeration) => enumeration.introspectable)
        .map<GiSymbolEntry>((enumeration) => ({
            kind: "enum",
            namespace,
            name: sanitizeTypeIdentifier(enumeration.name),
            doc: enumeration.doc,
            enumeration,
        })),
    ...namespace.callbacks
        .filter((callback) => isEmittableEntity(callback) && isSupportedCallback(library, callback))
        .map<GiSymbolEntry>((callback) => ({
            kind: "callback",
            namespace,
            name: sanitizeTypeIdentifier(callback.name),
            doc: callback.doc,
            callback,
        })),
    ...namespace.aliases
        .filter((alias) => isEmittableAlias(library, alias))
        .map<GiSymbolEntry>((alias) => ({
            kind: "alias",
            namespace,
            name: sanitizeTypeIdentifier(alias.name),
            doc: alias.doc,
            alias,
        })),
    ...namespace.constants
        .filter((constant) => isEmittableConstant(library, constant))
        .map<GiSymbolEntry>((constant) => ({
            kind: "constant",
            namespace,
            name: sanitizeIdentifier(constant.name),
            doc: constant.doc,
            constant,
        })),
];

const narrowToExactMatches = (candidates: SymbolEntry[], trimmed: string, isQualified: boolean): SymbolEntry[] => {
    if (candidates.length <= 1) {
        return candidates;
    }

    const exact = candidates.filter(
        (entry) => (isQualified ? `${entry.namespace.name}.${entry.name}` : entry.name) === trimmed,
    );

    return exact.length > 0 ? exact : candidates;
};

const compareScoredItems = (a: ScoredItem, b: ScoredItem): number =>
    b.score - a.score ||
    Number(a.isMember) - Number(b.isMember) ||
    a.name.length - b.name.length ||
    compareNames(a.name, b.name) ||
    compareNames(namespaceOrder(a.namespace), namespaceOrder(b.namespace)) ||
    compareNames(a.kind, b.kind);

const searchScore = (name: string, qualified: string[], query: string): number => {
    if (name === query || qualified.includes(query)) {
        return 3;
    }

    if (name.startsWith(query) || qualified.some((form) => form.startsWith(query))) {
        return 2;
    }

    if (name.includes(query) || qualified.some((form) => form.includes(query))) {
        return 1;
    }

    return 0;
};

const memberEntries = (
    owner: MemberOwnerEntry,
    options: SymbolPageOptions,
    elementName: string | undefined,
): MemberEntry[] =>
    memberSections(owner, options).flatMap((section) =>
        section.members
            .filter((member) => member.origin === undefined)
            .map((member) => {
                const lowerName = member.name.toLowerCase();
                const ownerName = owner.name.toLowerCase();

                return {
                    kind: section.kind,
                    owner,
                    name: member.name,
                    summary: member.summary,
                    lowerName,
                    lowerQualified: [
                        `${ownerName}.${lowerName}`,
                        `${owner.namespace.name.toLowerCase()}.${ownerName}.${lowerName}`,
                        ...(elementName === undefined ? [] : [`${elementName.toLowerCase()}.${lowerName}`]),
                    ],
                };
            }),
    );

const findOwnMembers = (
    owner: MemberOwnerEntry,
    options: SymbolPageOptions,
    name: string,
    kind: ApiMemberKind | undefined,
): MemberMatch[] => {
    const key = memberKey(name);

    return memberSections(owner, options)
        .filter((section) => kind === undefined || section.kind === kind)
        .flatMap((section) =>
            section.members
                .filter((member) => memberKey(member.name) === key)
                .map((member) => ({ owner, section, member, requestedOwner: undefined })),
        );
};

const memberSeparator = (query: string): number =>
    query.lastIndexOf(".", query.endsWith("]") ? query.lastIndexOf("[") : undefined);

const memberSymbol = (member: Pick<MemberEntry, "kind" | "owner" | "name" | "summary">): ApiSymbol => ({
    namespace: member.owner.namespace.name,
    name: `${member.owner.name}.${member.name}`,
    kind: member.kind,
    summary: member.summary,
});

const matchSymbol = (match: MemberMatch): ApiSymbol =>
    memberSymbol({ ...match.member, kind: match.section.kind, owner: match.owner });

const narrowToExactMembers = (matches: MemberMatch[], name: string): MemberMatch[] => {
    if (matches.length <= 1) {
        return matches;
    }

    const exact = matches.filter((match) => match.member.name === name);

    return exact.length > 0 ? exact : matches;
};

/** An index over the GIR data a project's bindings are generated from, queryable and renderable as Markdown. */
class ApiReference {
    private library: Library;
    private libraries: string[];
    private entries: SymbolEntry[] = [];
    private byQualified: Map<string, SymbolEntry[]> = new Map();
    private byName: Map<string, SymbolEntry[]> = new Map();
    private byNamespace: Map<string, SymbolEntry[]> = new Map();
    private elementsByClass: Map<string, string> = new Map();
    private members: MemberEntry[] | undefined;
    private overrideMembers: OverrideMembers = new Map();

    private props: ElementProps;
    private propsCatalog: PropsCatalog | undefined;
    private resolveFrom: string;
    private giInputs: GiInputs;
    private giFingerprint: GiFingerprint;
    private omittedProps: OmittedProps;
    private acceptedChildTypes: Record<string, string[]>;
    private lazyElements: string[];
    private lazyOmittedProps: ReadonlyMap<string, string[]>;
    private controlledProps: Record<string, Record<string, ControlledProp>>;

    /** Indexes every symbol and JSX element in the GIR data the options point at, and the names the overrides add. */
    constructor(options: ApiReferenceOptions) {
        this.libraries = options.libraries;
        this.props = options.props ?? {};
        this.omittedProps = options.omittedProps ?? {};
        this.acceptedChildTypes = options.acceptedChildTypes ?? {};
        this.lazyElements = options.lazyElements ?? [];
        this.controlledProps = options.controlledProps ?? {};
        this.library = Library.load(options.libraries, options.girPath, options.future);
        this.giInputs = {
            libraries: options.libraries,
            girPath: options.girPath,
            girFiles: this.library.girFiles,
            typelibFiles: this.library.typelibFiles,
            storeVersion: undefined,
            future: this.library.future,
        };
        this.giFingerprint = computeGiFingerprint(this.giInputs);
        this.resolveFrom = resolve(options.resolveFrom ?? process.cwd());
        this.buildIndex();
        this.lazyOmittedProps = lazyOmittedProps(buildGirIndex(this.library), this.lazyElements);
    }

    private applyElementConfig(): void {
        setElementProps(this.props);
        setOmittedProps(this.omittedProps, this.library.future);
        setAcceptedChildTypes(this.acceptedChildTypes);
        setLazyElements(this.lazyElements);
        setControlledProps(this.controlledProps);
    }

    private add(entry: SymbolEntry): void {
        this.entries.push(entry);

        const push = (map: Map<string, SymbolEntry[]>, key: string): void => {
            const list = map.get(key) ?? [];
            list.push(entry);
            map.set(key, list);
        };

        push(this.byQualified, qualifiedKey(entry));
        push(this.byName, entry.name.toLowerCase());
        push(this.byNamespace, entry.namespace.name);
    }

    private buildIndex(): void {
        this.applyElementConfig();
        const namespaces = [...this.library.namespaces.values()].filter(
            (namespace) => externalPackageFor(namespace.name) === undefined,
        );

        const exports = overrideExports(namespaces);
        const documentedFunctions = new Set(
            exports
                .filter((entry) => entry.kind === "function" && entry.doc !== undefined && entry.doc.length > 0)
                .map(qualifiedKey),
        );

        for (const namespace of namespaces) {
            this.byNamespace.set(namespace.name, []);
            this.indexNamespace(namespace, documentedFunctions);
        }

        this.overrideMembers = overrideMembers(namespaces);

        for (const entry of exports) {
            if (!this.byQualified.has(qualifiedKey(entry))) {
                this.add(entry);
            }
        }

        const elements = collectIntrinsicElementClasses(this.library).filter((entry) =>
            isMountableElement(this.library, entry),
        );

        for (const element of elements) {
            this.add({
                kind: "element",
                namespace: element.namespace,
                name: element.glibName,
                doc: element.klass.doc,
                element,
            });

            this.elementsByClass.set(`${element.namespace.name}.${element.klass.name}`, element.glibName);
        }
    }

    private indexNamespace(namespace: GirNamespace, documentedFunctions: Set<string>): void {
        const entries = [
            ...classEntries(namespace),
            ...recordEntries(namespace, this.library),
            ...valueEntries(namespace, this.library),
        ];

        for (const entry of entries) {
            this.add(entry);
        }

        this.indexFunctions(namespace, documentedFunctions);
    }

    /** Indexes the namespace's functions, except those an override with its own documentation replaces. */
    private indexFunctions(namespace: GirNamespace, documentedFunctions: Set<string>): void {
        if (namespace.sharedLibrary === undefined) {
            return;
        }

        const docsContext = docsSignatureContext(namespace, this.library);

        for (const fn of dedupeCallables(namespace.functions)) {
            const entry = functionEntry(namespace, docsContext, fn);

            if (entry !== undefined && !documentedFunctions.has(qualifiedKey(entry))) {
                this.add(entry);
            }
        }
    }

    private toApiSymbol(entry: SymbolEntry): ApiSymbol {
        const identifiers = entry.kind === "element" || isDeclaredEntry(entry) ? undefined : entryIdentifiers(entry);
        const linksFor = entry.kind === "element" ? elementDocLinksFor : docLinksFor;

        return {
            namespace: entry.namespace.name,
            name: entry.name,
            kind: entry.kind,
            summary: firstSentence(linksFor(this.library, entry.namespace), entry.doc, identifiers),
        };
    }

    private symbolPageOptions(): SymbolPageOptions {
        return {
            library: this.library,
            elementNameFor: (namespaceName, className) => this.elementsByClass.get(`${namespaceName}.${className}`),
            overrideMembers: this.overrideMembers,
        };
    }

    private elementPageContext(): ElementPageContext {
        this.propsCatalog ??= createPropsCatalog({
            library: this.library,
            props: this.props,
            resolveFrom: this.resolveFrom,
            declarationDir: freshDeclarationDir(this.resolveFrom, this.giInputs),
        });

        return {
            library: this.library,
            linkFor: (): string | undefined => undefined,
            handwrittenProps: this.propsCatalog.byType,
            lazyOmittedProps: this.lazyOmittedProps,
            overrideMembers: this.overrideMembers,
        };
    }

    private renderPage(entry: SymbolEntry): string {
        if (entry.kind === "element") {
            this.applyElementConfig();

            return renderElementPage(entry.element, this.elementPageContext());
        }

        if (isDeclaredEntry(entry)) {
            return renderDeclarationPage(entry, this.library);
        }

        return renderSymbolPage(entry, this.symbolPageOptions());
    }

    private findNamespace(name: string): GirNamespace | undefined {
        const lower = name.toLowerCase();

        for (const namespace of this.library.namespaces.values()) {
            if (namespace.name.toLowerCase() === lower && externalPackageFor(namespace.name) === undefined) {
                return namespace;
            }
        }

        return undefined;
    }

    private lookupCandidates(trimmed: string, kind: ApiSymbolKind | undefined): SymbolEntry[] {
        const query = trimmed.replace(TYPE_ONLY_EXPORT_QUERY, "$1");
        const isQualified = query.includes(".");
        const map = isQualified ? this.byQualified : this.byName;
        let candidates = map.get(query.toLowerCase()) ?? [];

        if (query !== trimmed) {
            candidates = candidates.filter((entry) => TYPE_ONLY_EXPORT_KINDS.has(entry.kind));
        }

        if (kind !== undefined) {
            candidates = candidates.filter((entry) => entry.kind === kind);
        }

        return narrowToExactMatches(candidates, query, isQualified);
    }

    private bindingTypeCandidates(trimmed: string): DeclaredSymbolEntry[] {
        const separator = trimmed.indexOf(".");
        const namespaceName = separator < 0 ? undefined : trimmed.slice(0, separator).toLowerCase();
        const typeName = trimmed.slice(separator + 1).toLowerCase();

        if (typeName.includes(".")) {
            return [];
        }

        return this.entries
            .filter(isBindingTypeOwner)
            .filter((owner) => {
                const className = sanitizeTypeIdentifier(owner.name).toLowerCase();

                return (
                    (namespaceName === undefined || owner.namespace.name.toLowerCase() === namespaceName) &&
                    typeName.length > className.length &&
                    typeName.startsWith(className)
                );
            })
            .flatMap((owner) =>
                bindingTypesFor(docsSignatureContext(owner.namespace, this.library), owner)
                    .filter((type) => type.name.toLowerCase() === typeName)
                    .map((type): DeclaredSymbolEntry => ({ kind: "alias", namespace: owner.namespace, ...type })),
            );
    }

    private elementNameFor(owner: MemberOwnerEntry): string | undefined {
        return isClassOwner(owner)
            ? this.elementsByClass.get(`${owner.namespace.name}.${owner.klass.name}`)
            : undefined;
    }

    private memberIndex(): MemberEntry[] {
        const options = this.symbolPageOptions();

        this.members ??= this.entries
            .filter(isMemberOwner)
            .flatMap((owner) => memberEntries(owner, options, this.elementNameFor(owner)));

        return this.members;
    }

    private memberOwnersFor(entry: SymbolEntry): MemberOwnerEntry[] {
        if (isMemberOwner(entry)) {
            return [entry];
        }

        const owner =
            entry.kind === "element"
                ? this.ownerEntry(entry.element.namespace.name, entry.element.klass.name)
                : undefined;

        return owner === undefined ? [] : [owner];
    }

    private scoreSymbols(query: string, namespaceFilter: string | undefined, kinds: KindSet | undefined): ScoredItem[] {
        const scored: ScoredItem[] = [];

        for (const entry of this.entries) {
            if (!isQueriedEntry(entry, namespaceFilter, kinds)) {
                continue;
            }

            const name = entry.name.toLowerCase();
            const score = searchScore(name, [`${entry.namespace.name.toLowerCase()}.${name}`], query);

            if (score > 0) {
                scored.push({
                    score,
                    isMember: false,
                    name: entry.name,
                    namespace: entry.namespace.name,
                    kind: entry.kind,
                    symbol: () => this.toApiSymbol(entry),
                });
            }
        }

        return scored;
    }

    private scoreMembers(query: string, namespaceFilter: string | undefined, kinds: KindSet | undefined): ScoredItem[] {
        if (kinds !== undefined && ![...kinds].some(isApiMemberKind)) {
            return [];
        }

        const isQualified = query.includes(".");
        const scored: ScoredItem[] = [];

        for (const member of this.memberIndex()) {
            if (!isQueriedEntry({ kind: member.kind, namespace: member.owner.namespace }, namespaceFilter, kinds)) {
                continue;
            }

            const score = searchScore(member.lowerName, isQualified ? member.lowerQualified : [], query);

            if (score > 0) {
                scored.push({
                    score,
                    isMember: true,
                    name: member.name,
                    namespace: member.owner.namespace.name,
                    kind: member.kind,
                    symbol: () => memberSymbol(member),
                });
            }
        }

        return scored;
    }

    private ownerEntry(namespaceName: string, className: string): ClassOwnerEntry | undefined {
        const key = `${namespaceName}.${sanitizeTypeIdentifier(className)}`.toLowerCase();

        return this.byQualified.get(key)?.find(isClassOwner);
    }

    private ancestorOwners(owner: MemberOwnerEntry): MemberOwnerEntry[] {
        if (!isClassOwner(owner)) {
            return [];
        }

        const ancestors = [...ancestorChain(this.library, owner.klass, owner.namespace.name)]
            .slice(1)
            .map((ancestor) => this.ownerEntry(ancestor.namespaceName, ancestor.klass.name));
        const interfaces = implementedInterfaces(owner.klass, owner.namespace, this.library).map((iface) =>
            this.ownerEntry(iface.namespace.name, iface.klass.name),
        );

        return [...ancestors, ...interfaces].filter((entry) => entry !== undefined);
    }

    private findMembers(owner: MemberOwnerEntry, name: string, kind: ApiMemberKind | undefined): MemberMatch[] {
        const options = this.symbolPageOptions();
        const own = findOwnMembers(owner, options, name, kind);

        if (own.length > 0) {
            return own;
        }

        for (const ancestor of this.ancestorOwners(owner)) {
            const inherited = findOwnMembers(ancestor, options, name, kind).filter(
                (match) => match.member.origin === undefined,
            );

            if (inherited.length > 0) {
                return inherited.map((match) => ({
                    ...match,
                    requestedOwner: `${owner.namespace.name}.${owner.name}`,
                }));
            }
        }

        return [];
    }

    private lookupMember(trimmed: string, kind: ApiMemberKind | undefined): ApiLookupResult {
        const separator = memberSeparator(trimmed);

        if (separator <= 0 || separator === trimmed.length - 1) {
            return { outcome: "notFound" };
        }

        const name = trimmed.slice(separator + 1);
        const owners = [
            ...new Set(
                this.lookupCandidates(trimmed.slice(0, separator), undefined).flatMap((entry) =>
                    this.memberOwnersFor(entry),
                ),
            ),
        ];
        const matches = narrowToExactMembers(
            owners.flatMap((owner) => this.findMembers(owner, name, kind)),
            name,
        );
        const match = matches[0];

        if (match === undefined) {
            return { outcome: "notFound" };
        }

        if (matches.length > 1) {
            return {
                outcome: "ambiguous",
                candidates: matches.map(matchSymbol),
            };
        }

        return {
            outcome: "page",
            symbol: matchSymbol(match),
            markdown: renderMemberPage(match),
        };
    }

    /** Paths of the `.gir` files the index was built from, including the ones pulled in as dependencies. */
    get girFiles(): string[] {
        return this.library.girFiles;
    }

    /**
     * Paths of the files read so far: the `.gir` files and typelibs, and once an element page has been rendered, the
     * modules that declare the element props and the ones they import.
     */
    get inputFiles(): string[] {
        return [
            ...this.library.girFiles,
            ...this.library.typelibFiles,
            ...(this.propsCatalog?.dependencies.files ?? []),
        ];
    }

    hasFreshInputs(): boolean {
        return (
            isGiFingerprintFresh(this.giFingerprint, this.giInputs) &&
            (this.propsCatalog === undefined || hasFreshPropsDependencies(this.propsCatalog.dependencies))
        );
    }

    /**
     * Resolves a name to a single symbol and renders its reference page, or to a single member of a class,
     * interface, record or enum and renders that member's section. A symbol name may be bare (`Toast`) or
     * qualified (`Adw.Toast`); a member is named after its owner (`Gio.File.replaceContentsAsync`,
     * `File.replaceContentsAsync`, or the JSX element `AdwToast.title` for the class it renders), and a member a
     * class inherits resolves to the ancestor or interface documenting it. A type the bindings declare beside a class,
     * interface or record, such as `Gtk.ButtonConstructorProps` or `Gtk.ButtonSignals`, resolves to a page of kind
     * `alias` showing its declaration. The type-only `$` export of a class, interface or record, such as `Gtk.$Button`,
     * resolves to the page of the class, interface or record. Names are matched case-insensitively, and dashes in signal
     * names are optional; a name several symbols or members answer to is reported as ambiguous rather than picked
     * between.
     *
     * The first page of a JSX element compiles the modules that declare the element props.
     *
     * @param kind Restricts the match to one kind, which is how a class and its JSX element, or a signal and
     *   a method of the same name, are told apart.
     * @throws If the query resolves to a JSX element and a module that declares element props does not compile.
     */
    lookup(query: string, kind?: ApiSymbolKind | ApiMemberKind): ApiLookupResult {
        const trimmed = query.trim();

        if (trimmed.length === 0) {
            return { outcome: "notFound" };
        }

        if (kind !== undefined && isApiMemberKind(kind)) {
            return this.lookupMember(trimmed, kind);
        }

        const indexed = this.lookupCandidates(trimmed, kind);
        const candidates =
            indexed.length === 0 && (kind === undefined || kind === "alias")
                ? this.bindingTypeCandidates(trimmed)
                : indexed;
        const entry = candidates[0];

        if (entry === undefined) {
            return kind === undefined ? this.lookupMember(trimmed, undefined) : { outcome: "notFound" };
        }

        if (candidates.length > 1) {
            return { outcome: "ambiguous", candidates: candidates.map((candidate) => this.toApiSymbol(candidate)) };
        }

        return { outcome: "page", symbol: this.toApiSymbol(entry), markdown: this.renderPage(entry) };
    }

    /**
     * Every indexed symbol the query keeps, ordered by namespace (Adw, then Gtk, then alphabetically) and
     * name. Members are searched and looked up, not enumerated here.
     */
    symbols(query: ApiSymbolQuery = {}): ApiSymbol[] {
        const namespaceFilter = query.namespace?.toLowerCase();
        const kinds = symbolKindSet(query.kinds);

        return this.entries
            .filter((entry) => isQueriedEntry(entry, namespaceFilter, kinds))
            .map((entry) => this.toApiSymbol(entry))
            .toSorted(compareApiSymbols);
    }

    /**
     * Symbols and class, interface, record and enum members whose name matches the query, best first: an exact
     * name beats a prefix, which beats a substring, a symbol beats a member, and shorter names win ties.
     * Members a class takes from an interface are found on the interface. An empty query matches nothing.
     * The first search indexes members, which renders every member section once.
     */
    search(options: ApiSearchOptions): ApiSymbol[] {
        const query = options.query.trim().toLowerCase();

        if (query.length === 0) {
            return [];
        }

        const limit = Math.max(1, Math.floor(options.limit ?? DEFAULT_SEARCH_LIMIT));
        const namespaceFilter = options.namespace?.toLowerCase();
        const kinds = symbolKindSet(options.kinds);
        const scored = [
            ...this.scoreSymbols(query, namespaceFilter, kinds),
            ...this.scoreMembers(query, namespaceFilter, kinds),
        ];
        scored.sort(compareScoredItems);

        return scored.slice(0, limit).map((item) => item.symbol());
    }

    /** A summary of every indexed namespace, ordered Adw, Gtk, then alphabetically. */
    namespaces(): ApiNamespaceSummary[] {
        const summaries = [...this.byNamespace].map(([name, entries]) => ({
            name,
            importPath: `@gtkx/gi/${namespaceDirectory({ name })}`,
            symbols: entries.filter((entry) => entry.kind !== "element").length,
            elements: entries.filter((entry) => entry.kind === "element").length,
        }));

        return sortStringsBy(summaries, (summary) => namespaceOrder(summary.name));
    }

    /**
     * Sorted names of everything a namespace contributes, JSX elements included. The namespace is matched
     * case-insensitively, and an unindexed one yields an empty array.
     */
    symbolNames(namespaceName: string): string[] {
        const namespace = this.findNamespace(namespaceName);

        if (namespace === undefined) {
            return [];
        }

        const entries = this.byNamespace.get(namespace.name) ?? [];

        return sortStrings(entries.map((entry) => entry.name));
    }

    /** Renders the reference's Markdown landing page: every namespace, its import path, and its totals. */
    overview(): string {
        const rows = this.namespaces().map(
            (summary) =>
                `| ${summary.name} | \`${summary.importPath}\` | ${String(summary.symbols)} | ` +
                `${String(summary.elements)} |`,
        );

        const librariesList = this.libraries.map((library) => `\`${library}\``).join(", ");

        return [
            "# API Reference",
            "",
            `Generated bindings for ${librariesList} and the namespaces they pull in. Classes, interfaces, ` +
                "records, enums, callbacks, aliases, functions, and constants are imported from " +
                "`@gtkx/gi/<namespace>`; JSX elements are imported from `@gtkx/jsx/<namespace>`.",
            "",
            "Every symbol has a reference page addressed by its qualified name (for example `Adw.Toast`, " +
                "`Gtk.Orientation`, `GLib.idleAdd`) and every JSX element by its element name " +
                "(for example `AdwToast`).",
            "",
            "| Namespace | Import | Symbols | JSX elements |",
            "| --- | --- | --- | --- |",
            ...rows,
            "",
        ].join("\n");
    }

    /**
     * Renders one namespace's Markdown page: its import line and its symbol names grouped by kind. The
     * namespace is matched case-insensitively, and an unindexed one yields undefined.
     */
    namespaceOverview(name: string): string | undefined {
        const namespace = this.findNamespace(name);

        if (namespace === undefined) {
            return undefined;
        }

        const entries = this.byNamespace.get(namespace.name) ?? [];
        const directory = namespaceDirectory(namespace);

        const lines = [
            `# ${namespace.name}`,
            "",
            `\`\`\`ts\nimport * as ${namespace.name} from "@gtkx/gi/${directory}";\n\`\`\``,
        ];

        for (const kind of API_SYMBOL_KINDS) {
            const names = entries.filter((entry) => entry.kind === kind).map((entry) => entry.name);

            if (names.length === 0) {
                continue;
            }

            lines.push(
                "",
                `## ${KIND_SECTION_TITLES[kind]}`,
                "",
                sortStrings(names)
                    .map((symbolName) => `\`${symbolName}\``)
                    .join(", "),
            );
        }

        lines.push("");

        return lines.join("\n");
    }
}

export type { ApiReference };
export {
    API_MEMBER_KINDS,
    API_SYMBOL_KINDS,
    loadApiReference,
    type ApiMemberKind,
    type ApiReferenceOptions,
    type ApiSymbolKind,
    type ApiSymbol,
    type ApiNamespaceSummary,
    type ApiLookupResult,
    type ApiSearchOptions,
    type ApiSymbolQuery,
};
