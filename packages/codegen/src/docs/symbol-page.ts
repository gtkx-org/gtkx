import { sanitizeTypeIdentifier, sortStringsBy, upperFirst } from "@gtkx/utils";
import type { ApiMemberKind } from "./api-reference.js";
import type { GirAnnotations } from "../gir/annotations.js";
import { callbackAsFunction, type GirCallback } from "../gir/callback.js";
import type { GirClass } from "../gir/class.js";
import { type EnumMember, enumMemberKey, type GirEnum } from "../gir/enum.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { GirRecord } from "../gir/record.js";
import { ModuleContext } from "../writer/context.js";
import type { DocLinks } from "../writer/gtk-doc.js";
import { ancestorClassMethodNames } from "../analysis/inheritance.js";
import { isOpaquePointerAlias } from "../analysis/scalar-pointer.js";
import { isEmittableSignal } from "../analysis/signal-admission.js";
import { renderAliasTargetTsType, renderTsType } from "../analysis/ts-type.js";
import { ancestorChain } from "../gir/ancestry.js";
import { type GirAlias, type GirConstant, type GirNamespace, namespaceDirectory } from "../gir/namespace.js";
import { callableDescription, callableNote, callableSpec, docIdentifiers } from "../store/gi/callable-doc.js";
import {
    dedupeCallables,
    instanceScope,
    matchStaticFinishFunction,
    renderInstanceMethodSignature,
    renderStaticSignature,
} from "../store/gi/callables.js";
import { callbackSignature } from "../store/gi/callback.js";
import { enumStaticFunctions } from "../store/gi/function.js";
import { constantLiteral } from "../store/gi/constant.js";
import { isSubclassOnly, requiresFactoryInitialization } from "../store/gi/constructor-props.js";
import { docLinksFor } from "../store/gi/doc-links.js";
import { annotationSpec } from "../store/gi/doc-spec.js";
import {
    LOOKED_UP_CALLBACK_DEPRECATION,
    lookedUpCallbackSignature,
    methodExportName,
    READY_CALLBACK_DEPRECATION,
    renderMethodReturnType,
    renderMethodSignature,
    renderPromisifiedSignature,
    resultClassTypeParameters,
} from "../store/gi/method.js";
import {
    isDescriptorFreeRead,
    resolveAccessor,
    type ResolvedAccessor,
    resolvePropertyMetadata,
} from "../store/gi/property-accessor.js";
import { instanceFieldOwner, instanceFieldSlots } from "../store/gi/class.js";
import { type FieldOwner, recordFieldOwner, resolveRecordFieldEntry } from "../store/gi/record-field-accessor.js";
import { computeRecordFieldSlots, type RecordFieldSlot } from "../store/gi/record-layout.js";
import { vfuncEntries } from "../store/gi/vtable.js";
import { implementedInterfaces, newlyImplementedInterfaces } from "../store/jsx/intrinsic-elements.js";
import { type BindingMemberOwner, bindingMembersFor } from "./binding-members.js";
import type { DocComment } from "./doc-comment.js";
import { isStaticKind, type OverrideMembers, overrideMembersFor, type PageMember } from "./override-members.js";
import {
    annotationNotes,
    docWithNote,
    classMethodEntries,
    deprecationMeta,
    docMarkdown,
    type DocNotes,
    docsSignatureContext,
    firstSentence,
    implementsLine,
    joinSections,
    type MetaDocEntry,
    metaMembers,
    originSignatureMembers,
    type OriginSignatureEntry,
    type PageSection,
    type SectionMember,
    plainText,
    propertyMetaLine,
    qualifiedClassName,
    renderDocsSignalHandlerType,
    renderDocsType,
    signalTags,
    sectionBlocks,
    type SignatureEntry,
    signatureMembers,
    staticSection,
    noteBlocks,
    specNotes,
} from "./render.js";

type GiSymbolBase = {
    namespace: GirNamespace;
    name: string;
    doc: string | undefined;
};

type GiSymbolEntry =
    | (GiSymbolBase & {
          kind: "class" | "interface";
          klass: GirClass;
      })
    | (GiSymbolBase & {
          kind: "record";
          record: GirRecord;
      })
    | (GiSymbolBase & {
          kind: "enum";
          enumeration: GirEnum;
      })
    | (GiSymbolBase & {
          kind: "callback";
          callback: GirCallback;
      })
    | (GiSymbolBase & {
          kind: "alias";
          alias: GirAlias;
      })
    | (GiSymbolBase & {
          kind: "function";
          fn: GirFunction;
      })
    | (GiSymbolBase & {
          kind: "constant";
          constant: GirConstant;
      });

/**
 * A name a namespace declares in TypeScript rather than in GIR, with its declaration: a name its overrides export, or a
 * type its bindings declare beside a class, interface or record.
 */
type DeclaredSymbolEntry = GiSymbolBase & DocComment & { kind: "alias" | "constant" | "function"; declaration: string };

type ClassSymbol = GiSymbolBase & { klass: GirClass };
type ClassPageSymbol = ClassSymbol & { kind: "class" | "interface" };
type RecordPageSymbol = GiSymbolBase & { kind: "record"; record: GirRecord };
type EnumPageSymbol = GiSymbolBase & { kind: "enum"; enumeration: GirEnum };

/** One kind of member on a class, interface, record or enum page, with its heading, intro and rendered members. */
type MemberSection = PageSection & { kind: ApiMemberKind };

type SymbolPageOptions = {
    library: Library;
    elementNameFor: (namespaceName: string, className: string) => string | undefined;
    overrideMembers: OverrideMembers;
};

type MemberOwner = {
    klass: GirClass;
    namespace: GirNamespace;
    origin: string | undefined;
};

type PropertyAccessorSetup = {
    context: ModuleContext;
    claimedNames: Set<string>;
    inheritedNames: Set<string> | undefined;
};

type ResolvedRecordField = NonNullable<ReturnType<typeof resolveRecordFieldEntry>>;

const qualifiedName = (entry: GiSymbolBase): string => `${entry.namespace.name}.${entry.name}`;
const pageNotes = (notes: DocNotes): string[] => noteBlocks({ ...notes, deprecated: undefined, since: undefined });

const frontmatter = (
    entry: GiSymbolBase,
    kindLabel: string,
    links: DocLinks,
    identifiers?: Map<string, string>,
): string => {
    const sentence = firstSentence(links, entry.doc, identifiers);
    const description = sentence.length > 0 ? sentence : `API reference for the ${qualifiedName(entry)} ${kindLabel}.`;

    return `---\ndescription: ${JSON.stringify(description)}\n---`;
};

const kindLine = (kindLabel: string, namespace: GirNamespace): string =>
    `\`${kindLabel}\` in \`@gtkx/gi/${namespaceDirectory(namespace)}\``;

const importBlock = (entry: GiSymbolBase): string =>
    `\`\`\`ts\nimport * as ${entry.namespace.name} from "@gtkx/gi/${namespaceDirectory(entry.namespace)}";\n\`\`\``;

const entryAnnotations = (entry: GiSymbolEntry): GirAnnotations => {
    switch (entry.kind) {
        case "class":
        case "interface": {
            return entry.klass.annotations;
        }
        case "record": {
            return entry.record.annotations;
        }
        case "enum": {
            return entry.enumeration.annotations;
        }
        case "callback": {
            return entry.callback.annotations;
        }
        case "alias": {
            return entry.alias.annotations;
        }
        case "function": {
            return entry.fn.annotations;
        }
        case "constant": {
            return entry.constant.annotations;
        }
    }
};

/** The names the bindings give the parameters a function's or callback's documentation refers to. */
const entryIdentifiers = (entry: GiSymbolEntry): Map<string, string> | undefined => {
    switch (entry.kind) {
        case "function": {
            return docIdentifiers(entry.fn);
        }
        case "callback": {
            return docIdentifiers(callbackAsFunction(entry.callback));
        }
        default: {
            return undefined;
        }
    }
};

const pageHeader = (entry: GiSymbolEntry, kindLabel: string, library: Library): string[] => {
    const links = docLinksFor(library, entry.namespace);
    const identifiers = entryIdentifiers(entry);

    return [
        frontmatter(entry, kindLabel, links, identifiers),
        `# ${qualifiedName(entry)}`,
        kindLine(kindLabel, entry.namespace),
        docMarkdown(links, entry.doc, identifiers),
        ...annotationNotes(links, entryAnnotations(entry), identifiers),
        importBlock(entry),
    ];
};

const elementNote = (entry: ClassSymbol, options: SymbolPageOptions): string[] => {
    const glibName = options.elementNameFor(entry.namespace.name, entry.klass.name);

    if (glibName === undefined) {
        return [];
    }

    return [
        `Also available as the \`${glibName}\` JSX element from ` +
            `\`@gtkx/jsx/${namespaceDirectory(entry.namespace)}\`; the \`${glibName}\` element page ` +
            "documents the JSX props.",
    ];
};

const hierarchySection = (entry: ClassSymbol, library: Library): string[] => {
    const ancestors = [...ancestorChain(library, entry.klass, entry.namespace.name)].slice(1).toReversed();

    const interfaces = implementedInterfaces(entry.klass, entry.namespace, library).map((iface) =>
        qualifiedClassName(iface.namespace.name, iface.klass.name),
    );

    if (ancestors.length === 0 && interfaces.length === 0) {
        return [];
    }

    const lines = ["## Hierarchy"];

    if (ancestors.length > 0) {
        const parts = ancestors.map(
            (ancestor) => `\`${qualifiedClassName(ancestor.namespaceName, ancestor.klass.name)}\``,
        );

        parts.push(`**${qualifiedName(entry)}**`);
        lines.push(parts.join(" → "));
    }

    lines.push(...implementsLine(interfaces));

    return lines;
};

const prerequisitesLine = (entry: ClassSymbol, library: Library): string[] => {
    const names = entry.klass.prerequisites.map((name) => {
        const resolved = library.resolveType(entry.namespace.name, name);

        if (resolved === undefined || (resolved.kind !== "class" && resolved.kind !== "interface")) {
            return `\`${name}\``;
        }

        return `\`${qualifiedClassName(resolved.namespace.name, resolved.value.name)}\``;
    });

    if (names.length === 0) {
        return [];
    }

    return [`Requires ${names.join(", ")}.`];
};

const interfaceImplementingIntro = (entry: ClassSymbol): string => {
    const qualified = qualifiedName(entry);

    return (
        `A class fills these vtable slots to adopt the interface: declare \`implements ${qualified}Impl\` ` +
        `on it and pass \`${qualified}\` in the \`implements\` option of \`registerClass\`. Every slot is ` +
        "optional, and one the class leaves out keeps whatever the interface installs by default. The " +
        "methods, properties, and signals above come from GLib dispatch."
    );
};

const classImplementingIntro = (entry: ClassSymbol): string => {
    const qualified = qualifiedName(entry);

    return (
        "A subclass declared with `registerClass` overrides these virtual methods to change what " +
        `\`${qualified}\` does: define the slot as a method on the subclass and call \`super.<slot>(...)\` ` +
        "to chain up to the inherited implementation. The call throws when no parent class fills the slot. " +
        "A slot the subclass leaves out keeps that implementation unchanged."
    );
};

const implementingIntro = (entry: ClassPageSymbol): string =>
    entry.kind === "interface" ? interfaceImplementingIntro(entry) : classImplementingIntro(entry);

const implementingSection = (entry: ClassPageSymbol, context: ModuleContext): MemberSection => ({
    kind: "vfunc",
    title: "## Implementing",
    intro: implementingIntro(entry),
    members: signatureMembers(
        vfuncEntries(context, entry.namespace.name, entry.klass).map(({ name, signature, doc, note, tags }) => ({
            name,
            signature,
            doc: docWithNote(tags, doc, note),
            notes: specNotes(tags),
        })),
    ),
});

const memberOwners = (entry: ClassSymbol, library: Library): MemberOwner[] => [
    { klass: entry.klass, namespace: entry.namespace, origin: undefined },
    ...newlyImplementedInterfaces(entry.klass, entry.namespace, library).map((iface) => ({
        klass: iface.klass,
        namespace: iface.namespace,
        origin: qualifiedClassName(iface.namespace.name, iface.klass.name),
    })),
];

const interfaceMethodNames = (library: Library, owner: MemberOwner): string[] => {
    const context = docsSignatureContext(owner.namespace, library);
    const className = sanitizeTypeIdentifier(owner.klass.name);
    const methods = dedupeCallables(owner.klass.methods);

    const scope = instanceScope(className, {
        constructors: dedupeCallables(owner.klass.constructors),
        functions: dedupeCallables(owner.klass.functions),
        methods,
    });

    const names: string[] = [];

    for (const callable of methods) {
        const rendered = renderInstanceMethodSignature(context, { ...callable, doc: undefined }, scope);

        if (rendered === undefined) {
            continue;
        }

        names.push(methodExportName(callable));
    }

    return names;
};

const propertyAccessorSetup = (
    owner: MemberOwner,
    library: Library,
    isUseClassRenames: boolean,
): PropertyAccessorSetup => {
    const context = docsSignatureContext(owner.namespace, library);
    const claimedNames = new Set(
        isUseClassRenames
            ? classMethodEntries(library, owner.namespace, owner.klass).map((item) => item.name)
            : interfaceMethodNames(library, owner),
    );

    return {
        context,
        claimedNames,
        inheritedNames: isUseClassRenames ? ancestorClassMethodNames(context, owner.klass) : undefined,
    };
};

const getAccessNotes = (accessor: ResolvedAccessor): string[] => {
    if (!accessor.isWritable) {
        return ["read-only"];
    }

    if (!accessor.hasGetter) {
        return ["write-only"];
    }

    return accessor.readType === accessor.writeType ? [] : [`writes \`${accessor.writeType}\``];
};

const documentedAccessorType = (accessor: ResolvedAccessor): string =>
    accessor.hasGetter ? accessor.readType : accessor.writeType;

const hiddenPropertyAccessNotes = (accessor: ResolvedAccessor): string[] => [
    ...getAccessNotes(accessor),
    ...(isDescriptorFreeRead(accessor) ? ["read with `GObject.getProperty`"] : []),
    ...(accessor.isWritable && accessor.supportsDescriptorFreeAccess ? ["write with `GObject.setProperty`"] : []),
];

const ownerPropertyEntries = (owner: MemberOwner, setup: PropertyAccessorSetup, seen: Set<string>): MetaDocEntry[] => {
    const entries: MetaDocEntry[] = [];

    for (const property of owner.klass.properties) {
        const fieldAccessor = resolveAccessor({
            context: setup.context,
            property,
            claimedNames: setup.claimedNames,
            inheritedNames: setup.inheritedNames,
        });
        const accessor = fieldAccessor ?? resolvePropertyMetadata(setup.context, property);

        if (accessor === undefined || seen.has(accessor.jsName)) {
            continue;
        }

        seen.add(accessor.jsName);

        entries.push({
            name: accessor.jsName,
            meta: propertyMetaLine({
                library: setup.context.library,
                type: documentedAccessorType(accessor),
                property,
                accessNotes:
                    fieldAccessor === undefined ? hiddenPropertyAccessNotes(accessor) : getAccessNotes(accessor),
                origin: owner.origin,
            }),
            doc: docMarkdown(setup.context.docLinks, property.doc),
            notes: specNotes(annotationSpec(setup.context.docLinks, property.annotations)),
            origin: owner.origin,
        });
    }

    return entries;
};

const propertiesSection = (entry: ClassPageSymbol, library: Library): MemberSection => {
    const seen: Set<string> = new Set();
    const entries: MetaDocEntry[] = [];

    for (const [index, owner] of memberOwners(entry, library).entries()) {
        const isUseClassRenames = index === 0 && entry.kind === "class";
        const setup = propertyAccessorSetup(owner, library, isUseClassRenames);
        entries.push(...ownerPropertyEntries(owner, setup, seen));
    }

    const intro =
        "Properties are normally read and written as instance fields. Collision exceptions are marked with " +
        "their `GObject.getProperty` or `GObject.setProperty` escape hatch. Changes to a readable property can be " +
        'observed with `GObject.signalConnect(instance, "notify::<property-name>", handler)`. Properties inherited ' +
        "from ancestors are documented on their own pages.";

    return { kind: "property", title: "## Properties", intro, members: metaMembers(entries) };
};

const ownerSignalEntries = (owner: MemberOwner, library: Library, seen: Set<string>): OriginSignatureEntry[] => {
    const entries: OriginSignatureEntry[] = [];

    for (const signal of owner.klass.signals) {
        if (seen.has(signal.name)) {
            continue;
        }

        seen.add(signal.name);

        if (!isEmittableSignal(library, signal)) {
            continue;
        }

        const tags = signalTags(docLinksFor(library, owner.namespace), library, signal, false);

        entries.push({
            name: signal.name,
            signature: renderDocsSignalHandlerType(library, signal),
            doc: docMarkdown(tags.links, signal.doc, tags.identifiers),
            notes: specNotes(tags),
            origin: owner.origin,
        });
    }

    return entries;
};

const signalsSection = (entry: ClassSymbol, library: Library): MemberSection => {
    const seen: Set<string> = new Set();
    const entries: OriginSignatureEntry[] = [];

    for (const owner of memberOwners(entry, library)) {
        entries.push(...ownerSignalEntries(owner, library, seen));
    }

    const intro =
        'Connect with `GObject.signalConnect(instance, "<signal>", handler)`. ' +
        "Signals inherited from ancestors are documented on their own pages.";

    return { kind: "signal", title: "## Signals", intro, members: originSignatureMembers(entries) };
};

const classMethodsSection = (entry: ClassSymbol, library: Library): MemberSection => ({
    kind: "method",
    title: "## Methods",
    intro: "Methods are called on instances. Methods inherited from ancestors are documented on their own pages.",
    members: signatureMembers(classMethodEntries(library, entry.namespace, entry.klass)),
});

type StaticSectionsOptions = {
    entry: GiSymbolBase;
    context: ModuleContext;
    constructors: GirFunction[];
    functions: GirFunction[];
};

/**
 * Names the constructors a page lists: `constructor` behind `new` unless it only throws, and `new` or another static
 * constructor.
 */
const constructorsIntro = (qualified: string, members: SectionMember[], isNewRejected: boolean): string => {
    const names = members.map((member) => member.name);
    const statics = names.filter((name) => name !== "constructor");
    const example = statics.includes("new") ? "new" : statics[0];

    return [
        ...(names.includes("constructor") && !isNewRejected ? [`\`new ${qualified}(...)\` runs \`constructor\`.`] : []),
        ...(example === undefined
            ? []
            : [`Static constructors are called on the class, as in \`${qualified}.${example}(...)\`.`]),
    ].join(" ");
};

const staticSections = (options: StaticSectionsOptions): MemberSection[] => {
    const qualified = qualifiedName(options.entry);
    const siblings = [...options.constructors, ...options.functions];

    return [
        {
            kind: "constructor",
            ...staticSection({
                title: "## Constructors",
                intro: "",
                context: options.context,
                callables: options.constructors,
                siblings,
                returnTypeOverride: options.entry.name,
            }),
        },
        {
            kind: "staticMethod",
            ...staticSection({
                title: "## Static methods",
                intro: `Static methods are called on the class: \`${qualified}.<method>(...)\`.`,
                context: options.context,
                callables: options.functions,
                siblings,
            }),
        },
    ];
};

const classMemberSections = (entry: ClassPageSymbol, library: Library): MemberSection[] => {
    const context = docsSignatureContext(entry.namespace, library);
    const properties = propertiesSection(entry, library);
    const methods = classMethodsSection(entry, library);
    const claimedNames = new Set([...properties.members, ...methods.members].map((member) => member.name));

    return [
        ...staticSections({
            entry,
            context,
            constructors: entry.klass.constructors,
            functions: entry.klass.functions,
        }),
        properties,
        fieldsSection(
            context,
            { slots: instanceFieldSlots(context, entry.klass), owner: instanceFieldOwner(entry.klass) },
            claimedNames,
        ),
        signalsSection(entry, library),
        methods,
        implementingSection(entry, context),
    ];
};

const classPage = (entry: ClassPageSymbol, options: SymbolPageOptions): string => {
    const { library } = options;

    return joinSections([
        ...pageHeader(entry, entry.kind, library),
        ...elementNote(entry, options),
        ...(entry.kind === "interface" ? prerequisitesLine(entry, library) : hierarchySection(entry, library)),
        ...memberSections(entry, options).flatMap(sectionBlocks),
    ]);
};

const sectionKindFor = (sections: MemberSection[], member: PageMember): ApiMemberKind =>
    sections.find(
        (section) =>
            isStaticKind(section.kind) === isStaticKind(member.kind) &&
            section.members.some((own) => own.name === member.name),
    )?.kind ?? member.kind;

/**
 * Places members in the sections of a page: a member replaces the member of the same name on its side of the class,
 * static or instance, and joins the section of its own kind otherwise. A member whose section the page lacks is left
 * out.
 */
const withMembers = (sections: MemberSection[], members: PageMember[]): MemberSection[] =>
    sections.map((section) => {
        const replacements = signatureMembers(
            members.filter((member) => sectionKindFor(sections, member) === section.kind),
        );
        const replaced = new Set(replacements.map((member) => member.name));

        return {
            ...section,
            members: sortStringsBy(
                [...section.members.filter((member) => !replaced.has(member.name)), ...replacements],
                (member) => member.name,
            ),
        };
    });

const MEMBER_KIND_LABELS: Record<ApiMemberKind, string> = {
    constructor: "constructor",
    staticMethod: "static method",
    property: "property",
    signal: "signal",
    method: "method",
    field: "field",
    vfunc: "virtual method",
    value: "value",
};

const withBindingMembers = (
    entry: GiSymbolBase & BindingMemberOwner,
    library: Library,
    sections: MemberSection[],
): MemberSection[] => withMembers(sections, bindingMembersFor(docsSignatureContext(entry.namespace, library), entry));

const generatedMemberSections = (entry: GiSymbolEntry, library: Library): MemberSection[] => {
    switch (entry.kind) {
        case "class":
        case "interface": {
            return withBindingMembers(entry, library, classMemberSections(entry, library));
        }
        case "record": {
            return withBindingMembers(entry, library, recordMemberSections(entry, library));
        }
        case "enum": {
            return withBindingMembers(entry, library, [
                enumValueSection(entry, library),
                ENUM_PROPERTY_SECTION,
                enumStaticSection(
                    entry,
                    signatureMembers(enumStaticEntries(entry, docsSignatureContext(entry.namespace, library))),
                ),
            ]);
        }
        default: {
            return [];
        }
    }
};

/** Whether `new` on the entry's own class throws: only a factory or a subclass constructs its instances. */
const rejectsNew = (entry: GiSymbolEntry, library: Library): boolean =>
    entry.kind === "class" &&
    (isSubclassOnly(entry.klass, entry.namespace.name) ||
        requiresFactoryInitialization(docsSignatureContext(entry.namespace, library), entry.klass));

/**
 * The member sections of a class, interface, record or enum page in page order, with the members the overrides declare
 * on it, and empty for any other kind.
 */
const memberSections = (entry: GiSymbolEntry, options: SymbolPageOptions): MemberSection[] => {
    const overrides = overrideMembersFor(options.overrideMembers, entry.namespace.name, entry.name);
    const isNewRejected =
        !overrides.some((member) => member.name === "constructor") && rejectsNew(entry, options.library);

    return withMembers(generatedMemberSections(entry, options.library), overrides).map((section) =>
        section.kind === "constructor"
            ? { ...section, intro: constructorsIntro(qualifiedName(entry), section.members, isNewRejected) }
            : section,
    );
};

const ownerKindLabel = (entry: GiSymbolEntry): string => {
    switch (entry.kind) {
        case "record": {
            return recordKindLabel(entry);
        }
        case "enum": {
            return enumKindLabel(entry);
        }
        default: {
            return entry.kind;
        }
    }
};

/** Which member of which page to render on its own, and the subclass it was requested through, if any. */
type MemberPageOptions = {
    owner: GiSymbolEntry;
    section: MemberSection;
    member: SectionMember;
    requestedOwner: string | undefined;
};

/** Renders one member's section of its owner's page, with the heading and import line it needs on its own. */
const renderMemberPage = ({ owner, section, member, requestedOwner }: MemberPageOptions): string => {
    const ownerName = qualifiedName(owner);

    return joinSections([
        `# ${ownerName}.${member.name}`,
        `\`${MEMBER_KIND_LABELS[section.kind]}\` of the \`${ownerName}\` ${ownerKindLabel(owner)} in ` +
            `\`@gtkx/gi/${namespaceDirectory(owner.namespace)}\``,
        ...(requestedOwner === undefined ? [] : [`\`${requestedOwner}\` inherits it from \`${ownerName}\`.`]),
        importBlock(owner),
        section.intro,
        member.block,
    ]);
};

const renderSymbolPage = (entry: GiSymbolEntry, options: SymbolPageOptions): string => {
    switch (entry.kind) {
        case "class":
        case "interface": {
            return classPage(entry, options);
        }
        case "record": {
            return recordPage(entry, options);
        }
        case "enum": {
            return enumPage(entry, options);
        }
        case "callback": {
            return callbackPage(entry, options.library);
        }
        case "alias": {
            return aliasPage(entry, options.library);
        }
        case "function": {
            return functionPage(entry, options.library);
        }
        case "constant": {
            return constantPage(entry, options.library);
        }
    }
};

const recordInstanceEntries = (context: ModuleContext, record: GirRecord): SignatureEntry[] => {
    const entries: SignatureEntry[] = [];

    for (const callable of dedupeCallables(record.methods)) {
        const rendered = renderStaticSignature(context, callable);

        if (rendered === undefined) {
            continue;
        }

        const tags = callableSpec(context, callable, {});

        entries.push({
            name: rendered.name,
            signature: rendered.signature,
            doc: docWithNote(tags, callable.doc, callableNote(context, callable, undefined)),
            notes: specNotes(tags),
        });
    }

    return sortStringsBy(entries, (item) => item.name);
};

const recordMemberSections = (entry: RecordPageSymbol, library: Library): MemberSection[] => {
    const docsContext = docsSignatureContext(entry.namespace, library);
    const methodEntries = recordInstanceEntries(docsContext, entry.record);
    const claimedNames = new Set(methodEntries.map((item) => item.name));

    return [
        ...staticSections({
            entry,
            context: docsContext,
            constructors: entry.record.constructors,
            functions: entry.record.functions,
        }),
        {
            kind: "property",
            title: "## Properties",
            intro: "Properties are read as instance fields.",
            members: [],
        },
        fieldsSection(
            docsContext,
            {
                slots: computeRecordFieldSlots(docsContext, entry.record.fields, entry.record.isUnion).slots,
                owner: recordFieldOwner(new ModuleContext(entry.namespace, library), entry.record),
            },
            claimedNames,
        ),
        {
            kind: "method",
            title: "## Methods",
            intro: "Methods are called on instances.",
            members: signatureMembers(methodEntries),
        },
    ];
};

const recordKindLabel = (entry: RecordPageSymbol): string => (entry.record.isUnion ? "union" : "record");

const recordPage = (entry: RecordPageSymbol, options: SymbolPageOptions): string =>
    joinSections([
        ...pageHeader(entry, recordKindLabel(entry), options.library),
        ...memberSections(entry, options).flatMap(sectionBlocks),
    ]);

const fieldMeta = (field: ResolvedRecordField): string =>
    [`\`${field.tsType}\``, ...(field.isWritable ? [] : ["read-only"]), ...deprecationMeta(field.annotations)].join(
        " · ",
    );

const fieldsSection = (
    context: ModuleContext,
    { slots, owner }: { slots: RecordFieldSlot[]; owner: FieldOwner },
    claimedNames: Set<string>,
): MemberSection => {
    const entries: MetaDocEntry[] = [];

    for (const slot of slots) {
        const field = resolveRecordFieldEntry(context, slot, claimedNames, owner);

        if (field === undefined) {
            continue;
        }

        entries.push({
            name: field.jsName,
            meta: fieldMeta(field),
            doc: docMarkdown(context.docLinks, field.doc),
            notes: specNotes({ ...annotationSpec(context.docLinks, field.annotations), throws: field.throws }),
        });
    }

    return { kind: "field", title: "## Fields", intro: "", members: metaMembers(entries) };
};

const memberDescription = (member: EnumMember, links: DocLinks): string => {
    const markers = deprecationMeta(member.annotations).map((note) => `**${upperFirst(note)}.**`);

    return [...markers, plainText(links, member.doc)]
        .filter((part) => part.length > 0)
        .join(" ")
        .replaceAll("|", String.raw`\|`);
};

const enumFunctionSections = (
    entry: GiSymbolBase,
    qualified: string,
    statics: ReturnType<typeof enumStaticFunctions>,
): string[] => {
    if (statics.length === 0) {
        return [];
    }

    const namespaceName = entry.namespace.name;
    const rows = statics.map(
        ({ name, exportName }) => `| \`${qualified}.${name}()\` | \`${namespaceName}.${exportName}()\` |`,
    );

    return [
        "## Functions",
        "Each function is also exported from the namespace under its flat name.",
        ["| Function | Namespace export |", "| --- | --- |", ...rows].join("\n"),
    ];
};

const enumKindLabel = (entry: EnumPageSymbol): string =>
    entry.enumeration.errorDomain === undefined ? entry.enumeration.kind : "error domain";

const enumStaticEntries = (entry: EnumPageSymbol, context: ModuleContext): SignatureEntry[] =>
    enumStaticFunctions(context, entry.enumeration.name).map(({ name, fn }) => {
        const siblings = entry.namespace.functions;
        const finishFn = matchStaticFinishFunction(context, fn, siblings);

        const tags = callableSpec(context, fn, { finishFn });

        return {
            name,
            signature: functionSignature({ context, name, fn, siblings, keyword: "" }),
            doc: docWithNote(tags, callableDescription(fn, finishFn), callableNote(context, fn, finishFn)),
            notes: specNotes(tags),
        };
    });

const ENUM_PROPERTY_SECTION: MemberSection = { kind: "property", title: "## Properties", intro: "", members: [] };

const enumStaticSection = (entry: EnumPageSymbol, members: SectionMember[]): MemberSection => ({
    kind: "staticMethod",
    title: "## Static methods",
    intro: `Static methods are called on the ${enumKindLabel(entry)}: \`${qualifiedName(entry)}.<method>(...)\`.`,
    members,
});

const enumUsage = (entry: EnumPageSymbol): string => {
    const { enumeration } = entry;
    const qualified = qualifiedName(entry);

    const usage =
        enumeration.errorDomain === undefined
            ? `Members are accessed as \`${qualified}.<member>\`.`
            : `Members are error codes for the \`${enumeration.errorDomain}\` GError domain, ` +
              `accessed as \`${qualified}.<member>\`.`;

    const gtype =
        enumeration.glibGetType === undefined
            ? ""
            : ` \`${qualified}.__type__\` is its GType, and \`${qualified}\` itself can be passed wherever a GType is taken.`;

    return `${usage}${gtype}`;
};

/** The members of an enum, which its page shows as a table and lookups and the member index read one at a time. */
const enumValueSection = (entry: EnumPageSymbol, library: Library): MemberSection => {
    const links = docLinksFor(library, entry.namespace);

    return {
        kind: "value",
        title: "## Members",
        intro: enumUsage(entry),
        members: metaMembers(
            entry.enumeration.members.map((member) => ({
                name: enumMemberKey(member.name),
                meta: [`\`${member.value}\``, ...deprecationMeta(member.annotations)].join(" · "),
                doc: docMarkdown(links, member.doc),
            })),
        ),
    };
};

const enumValueTable = (entry: EnumPageSymbol, library: Library): string[] => {
    const rows = entry.enumeration.members.map(
        (member) =>
            `| \`${enumMemberKey(member.name)}\` | \`${member.value}\` | ` +
            `${memberDescription(member, docLinksFor(library, entry.namespace))} |`,
    );

    return [
        "## Members",
        enumUsage(entry),
        ["| Member | Value | Description |", "| --- | --- | --- |", ...rows].join("\n"),
    ];
};

const enumPage = (entry: EnumPageSymbol, options: SymbolPageOptions): string => {
    const { library } = options;
    const statics = enumStaticFunctions(docsSignatureContext(entry.namespace, library), entry.enumeration.name);

    return joinSections([
        ...pageHeader(entry, enumKindLabel(entry), library),
        ...enumValueTable(entry, library),
        ...enumFunctionSections(entry, qualifiedName(entry), statics),
        ...withMembers(
            withBindingMembers(entry, library, [ENUM_PROPERTY_SECTION, enumStaticSection(entry, [])]),
            overrideMembersFor(options.overrideMembers, entry.namespace.name, entry.name),
        ).flatMap(sectionBlocks),
    ]);
};

const callbackPage = (entry: GiSymbolBase & { kind: "callback"; callback: GirCallback }, library: Library): string => {
    const docsContext = docsSignatureContext(entry.namespace, library);
    const { fn, options, signature: parameters, returnType } = callbackSignature(docsContext, entry.callback);
    const signature = `type ${entry.name} = (${parameters}) => ${returnType}`;

    return joinSections([
        ...pageHeader(entry, "callback", library),
        "## Signature",
        `\`\`\`ts\n${signature}\n\`\`\``,
        ...pageNotes(specNotes(callableSpec(docsContext, fn, options))),
    ]);
};

const aliasPage = (entry: GiSymbolBase & { kind: "alias"; alias: GirAlias }, library: Library): string => {
    const docsContext = docsSignatureContext(entry.namespace, library);
    const target = renderAliasTargetTsType(docsContext, entry.alias);

    return joinSections([...pageHeader(entry, "alias", library), `\`\`\`ts\ntype ${entry.name} = ${target}\n\`\`\``]);
};

type FunctionSignatureOptions = {
    context: ModuleContext;
    name: string;
    fn: GirFunction;
    siblings: GirFunction[];
    keyword: "" | "function ";
};

const functionSignature = ({ context, name, fn, siblings, keyword }: FunctionSignatureOptions): string => {
    const finishFn = matchStaticFinishFunction(context, fn, siblings);

    if (finishFn !== undefined) {
        const promisified = renderPromisifiedSignature(context, fn, finishFn);
        const generic = `${keyword}${name}${resultClassTypeParameters(context, fn, finishFn)}`;
        const promised = `${generic}(${promisified.signature}): ${promisified.returnType}`;

        return promisified.callbackSignature === undefined
            ? promised
            : `${promised}\n${READY_CALLBACK_DEPRECATION}${generic}(${promisified.callbackSignature}): void`;
    }

    const generic = `${keyword}${name}${resultClassTypeParameters(context, fn)}`;
    const returnType = renderMethodReturnType(context, fn);
    const signature = `${generic}(${renderMethodSignature(context, fn)}): ${returnType}`;
    const deprecatedSignature = lookedUpCallbackSignature(context, fn);

    return deprecatedSignature === undefined
        ? signature
        : `${signature}\n${LOOKED_UP_CALLBACK_DEPRECATION}${generic}(${deprecatedSignature}): ${returnType}`;
};

const functionPage = (entry: GiSymbolBase & { kind: "function"; fn: GirFunction }, library: Library): string => {
    const docsContext = docsSignatureContext(entry.namespace, library);
    const siblings = entry.namespace.functions;
    const signature = functionSignature({
        context: docsContext,
        name: entry.name,
        fn: entry.fn,
        siblings,
        keyword: "function ",
    });
    const finishFn = matchStaticFinishFunction(docsContext, entry.fn, siblings);
    const spec = callableSpec(docsContext, entry.fn, { finishFn });
    const note = callableNote(docsContext, entry.fn, finishFn) ?? "";

    return joinSections([
        ...pageHeader(entry, "function", library),
        `\`\`\`ts\n${signature}\n\`\`\``,
        note,
        ...pageNotes(specNotes(spec)),
    ]);
};

const constantPage = (entry: GiSymbolBase & { kind: "constant"; constant: GirConstant }, library: Library): string => {
    const docsContext = docsSignatureContext(entry.namespace, library);
    const type = isOpaquePointerAlias(library, entry.constant.type)
        ? renderTsType(docsContext, entry.constant.type, true)
        : renderDocsType(library, entry.constant.type, false);

    return joinSections([
        ...pageHeader(entry, "constant", library),
        `\`\`\`ts\nconst ${entry.name}: ${type} = ${constantLiteral(docsContext, entry.constant)}\n\`\`\``,
    ]);
};

/**
 * Renders the page of a name a namespace declares in TypeScript rather than in GIR: a name its overrides export, or a
 * type its bindings declare beside a class, interface or record.
 */
const renderDeclarationPage = (entry: DeclaredSymbolEntry, library: Library): string =>
    joinSections([
        frontmatter(entry, entry.kind, docLinksFor(library, entry.namespace)),
        `# ${qualifiedName(entry)}`,
        kindLine(entry.kind, entry.namespace),
        entry.doc,
        ...noteBlocks({ ...entry.notes, params: [], labeled: [], examples: [] }),
        importBlock(entry),
        `\`\`\`ts\n${entry.declaration}\n\`\`\``,
        ...pageNotes(entry.notes),
    ]);

export {
    entryIdentifiers,
    memberSections,
    renderMemberPage,
    renderDeclarationPage,
    renderSymbolPage,
    type DeclaredSymbolEntry,
    type GiSymbolEntry,
    type MemberSection,
    type SymbolPageOptions,
    withMembers,
};
