import { sanitizeTypeIdentifier, sortStringsBy } from "@gtkx/utils";
import type { GirAnnotations } from "../gir/annotations.js";
import type { GirClass } from "../gir/class.js";
import { enumMemberKey } from "../gir/enum.js";
import type { GirFunction } from "../gir/function.js";
import type { Library } from "../gir/library.js";
import type { GirNamespace } from "../gir/namespace.js";
import type { GirCallable } from "../gir/parameter.js";
import type { GirProperty } from "../gir/property.js";
import type { TypeId } from "../gir/type-id.js";
import type { JsDocSpec } from "../writer/doc-tags.js";
import {
    renderHandlerResultType,
    renderSignalHandlerParameters,
    signalHandlerCallable,
} from "../analysis/param-structure.js";
import { recordTypeTarget, renderBaseType, renderReadonlyView, type TsTypeTarget } from "../analysis/ts-type.js";
import { callableDescription, callableNote, callableSpec } from "../store/gi/callable-doc.js";
import {
    dedupeCallables,
    instanceMemberDescription,
    instanceMemberNote,
    instanceMemberSpec,
    instanceScope,
    matchStaticFinishFunction,
    renderInstanceMethodSignature,
    renderStaticSignature,
} from "../store/gi/callables.js";
import { elementDocLinksFor } from "../store/gi/doc-links.js";
import { annotationSpec, selfHandlerSpec, signalHandlerSpec } from "../store/gi/doc-spec.js";
import { methodExportName } from "../store/gi/method.js";
import { isReadonlySignalArgument } from "../store/gi/signal.js";
import { ModuleContext } from "../writer/context.js";
import { stripDocMedia } from "../writer/doc-tags.js";
import { type DocLinks, gtkDocToMarkdown } from "../writer/gtk-doc.js";
import {
    isFenceLine,
    stripManualMemoryManagement,
    stripStandaloneMemoryManagement,
} from "../writer/memory-management.js";

/** What the tags of a documentation comment say, in Markdown. */
type DocNotes = {
    params: { name: string; text: string }[];
    /** The tags that a page shows as a label with their text, such as `Returns`. */
    labeled: { label: string; text: string }[];
    deprecated: { since: string | undefined; text: string } | undefined;
    since: string | undefined;
    examples: string[];
};

type SignatureEntry = {
    name: string;
    signature: string;
    doc: string;
    notes: DocNotes;
};

type OriginSignatureEntry = SignatureEntry & { origin: string | undefined };

type SectionMember = {
    name: string;
    summary: string;
    block: string;
    origin: string | undefined;
};

type PageSection = {
    title: string;
    intro: string;
    members: SectionMember[];
};

type MetaDocEntry = {
    name: string;
    meta: string;
    doc: string;
    notes?: DocNotes | undefined;
    origin?: string | undefined;
};

type PropertyMetaOptions = {
    library: Library;
    type: string;
    property: GirProperty;
    accessNotes: string[];
    origin: string | undefined;
};

type StaticSectionOptions = {
    title: string;
    intro: string;
    context: ModuleContext;
    callables: GirFunction[];
    siblings: GirFunction[];
    returnTypeOverride?: string;
};

const DOCS_DEFAULT_VALUES: Record<string, string> = { TRUE: "true", FALSE: "false", NULL: "null" };
const DECIMAL_LITERAL = /^-?\d+\.\d+$/;
const HEADING_LINE = /^#{1,5}\s/;
const LEADING_NAMESPACES = ["Adw", "Gtk"];
const WHITESPACE_RUN = /\s+/g;

/**
 * A context for the documented namespace that qualifies the types it mentions with their namespace, as reference pages
 * show them.
 */
class DocsSignatureContext extends ModuleContext {
    override qualify(namespaceName: string, name: string): string {
        return `${namespaceName}.${name}`;
    }

    override qualifyType(namespaceName: string, name: string): string {
        return this.qualify(namespaceName, name);
    }
}

/** A context for the page of an element, whose documentation refers to a signal by the prop that handles it. */
class ElementSignatureContext extends DocsSignatureContext {
    override get docLinks(): DocLinks {
        return elementDocLinksFor(this.library, this.namespace);
    }
}

const docsTarget = (library: Library): TsTypeTarget =>
    recordTypeTarget(
        library,
        (name) => `${name.namespaceName}.${name.typeName}`,
        () => "GObject.Type",
    );

const renderDocsType = (library: Library, ref: TypeId | undefined, isNullable: boolean): string => {
    const base = renderBaseType(library, docsTarget(library), ref);

    return isNullable ? `${base} | null` : base;
};

const renderDocsHandlerResultType = (library: Library, signal: GirCallable): string =>
    renderHandlerResultType({
        library,
        signal,
        renderType: (ref, nullable) => renderDocsType(library, ref, nullable),
        shouldIncludeCallerAllocated: false,
        isOptOut: true,
    });

const renderDocsHandlerParameters = (library: Library, signal: GirCallable, hasReadonlyViews: boolean): string[] =>
    renderSignalHandlerParameters(library, signal, (ref, nullable, _transfer, parameter) => {
        const type =
            hasReadonlyViews && isReadonlySignalArgument({ library }, parameter)
                ? renderReadonlyView(library, ref, "ReadonlyView", (viewed) => renderDocsType(library, viewed, false))
                : renderDocsType(library, ref, false);

        return nullable ? `${type} | null` : type;
    });

const renderDocsSignalSignature = (library: Library, signal: GirCallable, selfType: string): string => {
    const handler = signalHandlerCallable(library, signal);
    const params = [
        ...renderDocsHandlerParameters(library, handler, library.future.v3ExactPropTypes),
        `self: ${selfType}`,
    ];

    return `(${params.join(", ")}) => ${renderDocsHandlerResultType(library, handler)}`;
};

const renderDocsSignalHandlerType = (library: Library, signal: GirCallable): string => {
    const handler = signalHandlerCallable(library, signal);

    return `(${renderDocsHandlerParameters(library, handler, true).join(", ")}) => ${renderDocsHandlerResultType(library, handler)}`;
};

const enumDefaultValue = (library: Library, property: GirProperty, value: string): string | undefined => {
    const resolved = property.type === undefined ? undefined : library.typeFor(property.type);

    if (resolved?.kind !== "enum") {
        return undefined;
    }

    const typeName = renderDocsType(library, property.type, false);
    const members = value
        .split("|")
        .map((identifier) => resolved.value.members.find((member) => member.cIdentifier === identifier.trim()));

    return members.every((member) => member !== undefined)
        ? members.map((member) => `${typeName}.${enumMemberKey(member.name)}`).join(" | ")
        : undefined;
};

const docsDefaultValue = (library: Library, property: GirProperty, value: string): string =>
    enumDefaultValue(library, property, value) ??
    DOCS_DEFAULT_VALUES[value] ??
    (DECIMAL_LITERAL.test(value) ? String(Number(value)) : value);

const demoteLine = (line: string, isInFence: boolean): { text: string; isInFence: boolean } => {
    if (isFenceLine(line)) {
        return { text: line, isInFence: !isInFence };
    }

    if (isInFence) {
        return { text: line, isInFence };
    }

    return { text: HEADING_LINE.test(line) ? `#${line}` : line, isInFence };
};

const demoteHeadings = (markdown: string): string => {
    let isInFence = false;
    const lines: string[] = [];

    for (const line of markdown.split("\n")) {
        const result = demoteLine(line, isInFence);
        isInFence = result.isInFence;
        lines.push(result.text);
    }

    return lines.join("\n");
};

const convertDocMarkdown = (
    links: DocLinks,
    doc: string,
    sanitize: (markdown: string) => string,
    identifiers: Map<string, string> | undefined,
): string => gtkDocToMarkdown(doc, links, (markdown) => sanitize(demoteHeadings(stripDocMedia(markdown))), identifiers);

const docMarkdown = (links: DocLinks, doc: string | undefined, identifiers?: Map<string, string>): string =>
    doc === undefined || doc.length === 0
        ? ""
        : convertDocMarkdown(links, doc, stripStandaloneMemoryManagement, identifiers);

const valueDocMarkdown = (links: DocLinks, doc: string | undefined, identifiers?: Map<string, string>): string =>
    doc === undefined || doc.length === 0
        ? ""
        : convertDocMarkdown(links, doc, stripManualMemoryManagement, identifiers);

const stripMarkdown = (markdown: string): string =>
    markdown
        .replaceAll(/```[\s\S]*?```/g, " ")
        .replaceAll(/`([^`]*)`/g, "$1")
        .replaceAll(/\[([^[\]]*)\]\([^)]*\)/g, "$1")
        .replaceAll(/[*#>]/g, "")
        .replaceAll(WHITESPACE_RUN, " ")
        .trim();

const inlineMarkdown = (links: DocLinks, doc: string | undefined, identifiers?: Map<string, string>): string =>
    docMarkdown(links, doc, identifiers).replaceAll(WHITESPACE_RUN, " ").trim();
const inlineValueMarkdown = (links: DocLinks, doc: string | undefined, identifiers?: Map<string, string>): string =>
    valueDocMarkdown(links, doc, identifiers).replaceAll(WHITESPACE_RUN, " ").trim();
const plainText = (links: DocLinks, doc: string | undefined): string => stripMarkdown(docMarkdown(links, doc));

const docWithNote = (tags: JsDocSpec, doc: string | undefined, note: string | undefined): string =>
    [docMarkdown(tags.links, doc, tags.identifiers), note ?? ""].filter((text) => text.length > 0).join("\n\n");

const markdownSummary = (markdown: string): string => {
    const text = stripMarkdown(markdown);

    if (text.length === 0) {
        return "";
    }

    const match = /^.*?[.!?](?=\s|$)/.exec(text);
    const sentence = match?.[0] ?? text;

    return sentence.length > 220 ? `${sentence.slice(0, 217)}...` : sentence;
};

const firstSentence = (links: DocLinks, doc: string | undefined, identifiers?: Map<string, string>): string =>
    markdownSummary(docMarkdown(links, doc, identifiers));

const elementSlug = (className: string): string =>
    className
        .replaceAll(/([a-z0-9])([A-Z])/g, "$1-$2")
        .replaceAll(/([A-Z])(?=[A-Z][a-z])/g, "$1-")
        .toLowerCase();

const implementsLine = (names: string[]): string[] => {
    if (names.length === 0) {
        return [];
    }

    const quotedNames = names.map((name) => `\`${name}\``).join(", ");

    return [`Implements ${quotedNames}.`];
};

const joinSections = (sections: string[]): string =>
    `${sections.filter((section) => section.length > 0).join("\n\n")}\n`;

const paramNotes = (params: DocNotes["params"]): string[] => {
    const bullets = params
        .filter((param) => param.text.length > 0)
        .map((param) => `- \`${param.name}\`: ${param.text}`);

    return bullets.length === 0 ? [] : [["**Parameters**", "", ...bullets].join("\n")];
};

const deprecationNote = (deprecation: DocNotes["deprecated"]): string[] => {
    if (deprecation === undefined) {
        return [];
    }

    const { since, text } = deprecation;
    const heading = since === undefined ? "**Deprecated.**" : `**Deprecated since ${since}.**`;
    const body = text.length === 0 ? heading : `${heading} ${text}`;

    return [`> ${body}`];
};

const sinceNote = (since: string | undefined): string[] =>
    since === undefined || since.length === 0 ? [] : [`_Available since ${since}._`];

const noteBlocks = (notes: DocNotes): string[] => [
    ...paramNotes(notes.params),
    ...notes.labeled.filter(({ text }) => text.length > 0).map(({ label, text }) => `**${label}** ${text}`),
    ...deprecationNote(notes.deprecated),
    ...sinceNote(notes.since),
    ...notes.examples.map((example) => `**Example**\n\n${example}`),
];

/** The notes of a GIR entry, whose documentation `spec` holds as the library wrote it. */
const specNotes = ({ links, identifiers, params, returns, throws, deprecated, since }: JsDocSpec): DocNotes => ({
    params: (params ?? []).map(({ name, doc }) => ({ name, text: inlineValueMarkdown(links, doc, identifiers) })),
    labeled: [
        { label: "Returns", text: valueDocMarkdown(links, returns, identifiers) },
        { label: "Throws", text: inlineMarkdown(links, throws, identifiers) },
    ],
    deprecated: deprecated && {
        since: deprecated.since,
        text: inlineMarkdown(links, deprecated.doc, identifiers),
    },
    since,
    examples: [],
});

const deprecationMeta = (annotations: GirAnnotations): string[] => {
    if (!annotations.isDeprecated) {
        return [];
    }

    const since = annotations.deprecatedSince;

    return [since === undefined ? "deprecated" : `deprecated since ${since}`];
};

const annotationNotes = (links: DocLinks, annotations: GirAnnotations, identifiers?: Map<string, string>): string[] =>
    noteBlocks(specNotes({ ...annotationSpec(links, annotations), identifiers }));

const signalTags = (links: DocLinks, library: Library, signal: GirCallable, isSelfIncluded: boolean): JsDocSpec =>
    isSelfIncluded ? selfHandlerSpec(links, library, signal) : signalHandlerSpec(links, library, signal);

const metaBlock = (entry: MetaDocEntry): string => {
    const lines = [`### \`${entry.name}\``, "", entry.meta];

    for (const note of [entry.doc, ...(entry.notes === undefined ? [] : noteBlocks(entry.notes))]) {
        if (note.length > 0) {
            lines.push("", note);
        }
    }

    return lines.join("\n");
};

const sectionMember = <Entry extends { name: string; doc: string; origin?: string | undefined }>(
    entry: Entry,
    render: (entry: Entry) => string,
): SectionMember => ({
    name: entry.name,
    summary: markdownSummary(entry.doc),
    block: render(entry),
    origin: entry.origin,
});

const metaMembers = (entries: MetaDocEntry[]): SectionMember[] =>
    sortStringsBy(entries, (item) => item.name).map((item) => sectionMember(item, metaBlock));

const sortedMetaBlocks = (entries: MetaDocEntry[]): string[] => metaMembers(entries).map((member) => member.block);

const sectionBlocks = (section: PageSection): string[] =>
    section.members.length === 0
        ? []
        : [section.title, section.intro, ...section.members.map((member) => member.block)];

const propertyMetaLine = ({ library, type, property, accessNotes, origin }: PropertyMetaOptions): string => {
    const meta = [`\`${type}\``];

    if (property.defaultValue !== undefined) {
        meta.push(`default \`${docsDefaultValue(library, property, property.defaultValue)}\``);
    }

    if (property.constructOnly) {
        meta.push("construct-only");
    }

    meta.push(...accessNotes, ...deprecationMeta(property.annotations));

    if (origin !== undefined) {
        meta.push(`from \`${origin}\``);
    }

    return meta.join(" · ");
};

const signatureBlock = (name: string, signature: string, notes: string[]): string => {
    const lines = [`### \`${name}\``, "", `\`\`\`ts\n${signature}\n\`\`\``];

    for (const note of notes) {
        if (note.length > 0) {
            lines.push("", note);
        }
    }

    return lines.join("\n");
};

const signatureEntryBlock = (entry: SignatureEntry, leadingNotes: string[] = []): string =>
    signatureBlock(entry.name, entry.signature, [...leadingNotes, entry.doc, ...noteBlocks(entry.notes)]);

const staticEntry = (options: StaticSectionOptions, callable: GirFunction): SignatureEntry | undefined => {
    const signature = renderStaticSignature(options.context, callable, {
        returnTypeOverride: options.returnTypeOverride,
        siblings: options.siblings,
    });

    if (signature === undefined) {
        return undefined;
    }

    const finishFn = matchStaticFinishFunction(options.context, callable, options.siblings);
    const tags = callableSpec(options.context, callable, { finishFn });

    return {
        name: signature.name,
        signature: signature.signature,
        doc: docWithNote(
            tags,
            callableDescription(callable, finishFn),
            callableNote(options.context, callable, finishFn),
        ),
        notes: specNotes(tags),
    };
};

const signatureMembers = (entries: SignatureEntry[]): SectionMember[] =>
    sortStringsBy(entries, (item) => item.name).map((item) =>
        sectionMember(item, (entry) => signatureEntryBlock(entry)),
    );

const staticSection = (options: StaticSectionOptions): PageSection => {
    const entries: SignatureEntry[] = [];

    for (const callable of dedupeCallables(options.callables)) {
        const entry = staticEntry(options, callable);

        if (entry !== undefined) {
            entries.push(entry);
        }
    }

    return { title: options.title, intro: options.intro, members: signatureMembers(entries) };
};

const namespaceOrder = (name: string): string => {
    const index = LEADING_NAMESPACES.indexOf(name);

    return index === -1 ? `1${name}` : `0${String(index)}`;
};

const docsSignatureContext = (namespace: GirNamespace, library: Library): ModuleContext =>
    new DocsSignatureContext(namespace, library);

const elementSignatureContext = (namespace: GirNamespace, library: Library): ModuleContext =>
    new ElementSignatureContext(namespace, library);

const originSignatureMembers = (entries: OriginSignatureEntry[]): SectionMember[] =>
    sortStringsBy(entries, (item) => item.name).map((item) =>
        sectionMember(item, (entry) =>
            signatureEntryBlock(entry, entry.origin === undefined ? [] : [`From \`${entry.origin}\`.`]),
        ),
    );

const originSignatureBlocks = (entries: OriginSignatureEntry[]): string[] =>
    originSignatureMembers(entries).map((member) => member.block);

const qualifiedClassName = (namespaceName: string, className: string): string =>
    `${namespaceName}.${sanitizeTypeIdentifier(className)}`;

const classMethodEntries = (library: Library, namespace: GirNamespace, klass: GirClass): SignatureEntry[] => {
    const signatureContext = docsSignatureContext(namespace, library);

    return instanceMethodEntries(signatureContext, klass);
};

const instanceMethodEntries = (signatureContext: ModuleContext, klass: GirClass): SignatureEntry[] => {
    const deduped = dedupeCallables(klass.methods);

    const scope = instanceScope(sanitizeTypeIdentifier(klass.name), {
        constructors: dedupeCallables(klass.constructors),
        functions: dedupeCallables(klass.functions),
        methods: deduped,
    });

    const entries: SignatureEntry[] = [];

    for (const method of deduped) {
        const rendered = renderInstanceMethodSignature(signatureContext, method, scope);

        if (rendered === undefined) {
            continue;
        }

        const tags = instanceMemberSpec(signatureContext, method, scope);

        entries.push({
            name: methodExportName(method),
            signature: signatureText(rendered),
            doc: docWithNote(
                tags,
                instanceMemberDescription(signatureContext, method, scope),
                instanceMemberNote(signatureContext, method, scope),
            ),
            notes: specNotes(tags),
        });
    }

    return sortStringsBy(entries, (entry) => entry.name);
};

const signatureText = (rendered: string): string => {
    const start = rendered.startsWith("/**") ? rendered.indexOf("*/") + 2 : 0;

    return rendered.slice(start).trim().replace(/;$/, "");
};

export {
    renderDocsType,
    renderDocsSignalSignature,
    renderDocsSignalHandlerType,
    annotationNotes,
    docWithNote,
    deprecationMeta,
    docMarkdown,
    firstSentence,
    elementSlug,
    metaMembers,
    originSignatureMembers,
    sectionBlocks,
    signatureMembers,
    staticSection,
    implementsLine,
    joinSections,
    plainText,
    propertyMetaLine,
    signalTags,
    sortedMetaBlocks,
    namespaceOrder,
    docsSignatureContext,
    elementSignatureContext,
    originSignatureBlocks,
    classMethodEntries,
    instanceMethodEntries,
    qualifiedClassName,
    noteBlocks,
    specNotes,
    type DocNotes,
    type MetaDocEntry,
    type SignatureEntry,
    type OriginSignatureEntry,
    type PageSection,
    type SectionMember,
};
