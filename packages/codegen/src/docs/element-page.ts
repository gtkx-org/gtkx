import { defaultPropName } from "@gtkx/config/elements";
import { sanitizeTypeIdentifier, toCamelIdentifier, upperFirst } from "@gtkx/utils";
import type { GirClass } from "../gir/class.js";
import type { Library } from "../gir/library.js";
import type { ModuleContext } from "../writer/context.js";
import type { DocLinks } from "../writer/gtk-doc.js";
import type { DocComment } from "./doc-comment.js";
import type { HandwrittenProp, HandwrittenProps, PropTypeShape } from "./handwritten-props.js";
import { type MemberSection, withMembers } from "./symbol-page.js";
import { ancestorClassMethodNames } from "../analysis/inheritance.js";
import { isEmittableProperty } from "../analysis/property-admission.js";
import { isEmittableSignal } from "../analysis/signal-admission.js";
import { ancestorChain } from "../gir/ancestry.js";
import { type GirNamespace, namespaceDirectory } from "../gir/namespace.js";
import { type GirProperty, isConstructableProperty } from "../gir/property.js";
import { elementDocLinksFor } from "../store/gi/doc-links.js";
import { annotationSpec, propNoteFor } from "../store/gi/doc-spec.js";
import { isKeptWhenRemoved } from "../store/gi/element-metadata.js";
import {
    isDescriptorFreeRead,
    resolveAccessor,
    type ResolvedAccessor,
    resolvePropertyMetadata,
} from "../store/gi/property-accessor.js";
import { acceptedChildTypesFor } from "../store/jsx/accepted-child-types.js";
import { elementPropTypeFor } from "../store/jsx/element-prop-imports.js";
import { LAZY_CHILDREN_PROP } from "../store/jsx/element-prop-types.js";
import { isMountableElement, isProvidedElement } from "../store/jsx/generated-elements.js";
import {
    getGlibName,
    type GlibNamedClass,
    implementedInterfaces,
    newlyImplementedInterfaces,
    signalHandlerName,
} from "../store/jsx/intrinsic-elements.js";
import { isOmittedProp, omittedPropKeysFor, omittedPropNamesFor } from "../store/jsx/omitted-props.js";
import {
    defaultPropDoc,
    inheritedControlledProperties,
    isControlledProp,
    isParentOwnedProp,
    isReactElementProp,
} from "../store/jsx/props.js";
import {
    annotationNotes,
    deprecationMeta,
    docMarkdown,
    docWithNote,
    elementSignatureContext,
    firstSentence,
    implementsLine,
    instanceMethodEntries,
    joinSections,
    type MetaDocEntry,
    noteBlocks,
    originSignatureBlocks,
    type OriginSignatureEntry,
    propertyMetaLine,
    qualifiedClassName,
    renderDocsSignalSignature,
    renderDocsType,
    sectionBlocks,
    signalTags,
    signatureMembers,
    sortedMetaBlocks,
    specNotes,
    staticSection,
} from "./render.js";
import { bindingMembersFor } from "./binding-members.js";
import { type OverrideMembers, overrideMembersFor } from "./override-members.js";

type ElementPageContext = {
    library: Library;
    linkFor: (glibName: string) => string | undefined;
    handwrittenProps: ReadonlyMap<string, HandwrittenProps>;
    lazyOmittedProps: ReadonlyMap<string, string[]>;
    overrideMembers: OverrideMembers;
};

type MemberOwner = {
    klass: GirClass;
    namespace: GirNamespace;
    origin: string | undefined;
    glibName: string | undefined;
};

const ownerLinks = (context: ElementPageContext, owner: MemberOwner): DocLinks =>
    elementDocLinksFor(context.library, owner.namespace);

type PropertyAccessorSetup = {
    context: ModuleContext;
    claimedNames: Set<string>;
    inheritedNames: Set<string> | undefined;
};

type PropertyEntryOptions = {
    context: ElementPageContext;
    owner: MemberOwner;
    property: GirProperty;
    jsName: string;
    hiddenAccessor: ResolvedAccessor | undefined;
};

/** An element that places a child in a container and holds its properties there. */
type ChildPlacement = {
    container: string;
    /** The prop of the container that takes the element, when that is not `children`. */
    slot?: string;
    element: string;
    /** The props of the element that an example shows. */
    props: string;
};

const LINE_START_IN_ITEM = /\n(?=.)/g;

const CHILD_PLACEMENTS: ChildPlacement[] = [
    { container: "AdwTabView", element: "AdwTabPage", props: 'title="Notes"' },
    { container: "AdwViewStack", element: "AdwViewStackPage", props: 'name="notes" title="Notes"' },
    { container: "GtkAssistant", element: "GtkAssistantPage", props: 'title="Welcome" complete' },
    {
        container: "GtkFixed",
        element: "GtkFixedLayoutChild",
        props: "transform={Gsk.Transform.new().translate(new Graphene.Point({ x: 20, y: 20 }))}",
    },
    { container: "GtkGrid", element: "GtkGridLayoutChild", props: "column={0} row={0}" },
    { container: "GtkNotebook", element: "GtkNotebookPage", props: 'tabLabel="Notes"' },
    { container: "GtkOverlay", slot: "overlay", element: "GtkOverlayLayoutChild", props: "measure" },
    { container: "GtkStack", element: "GtkStackPage", props: 'name="notes" title="Notes"' },
];

const frontmatter = (entry: GlibNamedClass, links: DocLinks): string => {
    const sentence = firstSentence(links, entry.klass.doc);
    const description = sentence.length > 0 ? sentence : `API reference for the ${entry.glibName} element.`;

    return `---\ndescription: ${JSON.stringify(description)}\n---`;
};

const importBlock = (library: Library, entry: GlibNamedClass): string => {
    const specifier = `@gtkx/jsx/${namespaceDirectory(entry.namespace)}`;

    return isMountableElement(library, entry)
        ? `\`\`\`tsx\nimport { ${entry.glibName} } from "${specifier}";\n\`\`\``
        : `\`\`\`ts\nimport type { ${entry.glibName}Props } from "${specifier}";\n\`\`\``;
};

const glibLabel = (context: ElementPageContext, glibName: string): string => {
    const link = context.linkFor(glibName);

    return link === undefined ? `\`${glibName}\`` : `[${glibName}](${link})`;
};

const hierarchySection = (entry: GlibNamedClass, context: ElementPageContext): string[] => {
    const ancestors = [...ancestorChain(context.library, entry.klass, entry.namespace.name)].slice(1).toReversed();

    if (ancestors.length === 0) {
        return [];
    }

    const parts = ancestors.map((ancestor) => {
        const glib = getGlibName(ancestor.klass);

        return glib === undefined
            ? `\`${qualifiedClassName(ancestor.namespaceName, ancestor.klass.name)}\``
            : glibLabel(context, glib);
    });

    parts.push(`**${entry.glibName}**`);
    const lines = ["## Hierarchy", parts.join(" → ")];

    const interfaces = implementedInterfaces(entry.klass, entry.namespace, context.library)
        .map((iface) => getGlibName(iface.klass))
        .filter((name): name is string => name !== undefined);

    lines.push(...implementsLine(interfaces));

    return lines;
};

const hasDescriptorFreeGetter = (accessor: ResolvedAccessor | undefined): boolean =>
    accessor !== undefined && isDescriptorFreeRead(accessor);

const hasDescriptorFreeSetter = (accessor: ResolvedAccessor | undefined): boolean =>
    accessor?.supportsDescriptorFreeAccess === true && accessor.isWritable;

const elementOwner = (entry: GlibNamedClass): MemberOwner => ({
    klass: entry.klass,
    namespace: entry.namespace,
    origin: undefined,
    glibName: entry.glibName,
});

const memberOwners = (entry: GlibNamedClass, context: ElementPageContext): MemberOwner[] => [
    elementOwner(entry),
    ...newlyImplementedInterfaces(
        entry.klass,
        entry.namespace,
        context.library,
        (glibName) => glibName !== undefined && elementPropTypeFor(glibName) !== undefined,
    ).map((iface) => {
        const glibName = getGlibName(iface.klass);

        return { klass: iface.klass, namespace: iface.namespace, origin: glibName, glibName };
    }),
];

const propertyEntry = (options: PropertyEntryOptions): MetaDocEntry => {
    const { context, owner, property, jsName, hiddenAccessor } = options;
    const isElement = isReactElementProp(context.library, owner, property);
    const isParentOwned = isParentOwnedProp(context.library, owner.klass, property);
    const baseType = isParentOwned ? "ReactElement" : renderDocsType(context.library, property.type, false);
    const type = isElement ? `${baseType} | ReactElement` : baseType;

    const accessNotes = [
        ...(isConstructableProperty(property) ? [] : [`read-only, observe with \`onNotify${upperFirst(jsName)}\``]),
        ...(isParentOwned ? ["an element configures the instance the parent owns"] : []),
        ...(hasDescriptorFreeGetter(hiddenAccessor) ? ["instance read with `GObject.getProperty`"] : []),
        ...(hasDescriptorFreeSetter(hiddenAccessor) ? ["instance write with `GObject.setProperty`"] : []),
    ];

    const tags = annotationSpec(ownerLinks(context, owner), property.annotations);

    return {
        name: jsName,
        meta: propertyMetaLine({ library: context.library, type, property, accessNotes, origin: owner.origin }),
        doc: docWithNote(
            tags,
            property.doc,
            propNoteFor(owner.glibName, property, isKeptWhenRemoved(context.library, owner.klass, property)),
        ),
        notes: specNotes(tags),
    };
};

const defaultPropEntry = (
    context: ElementPageContext,
    owner: MemberOwner,
    property: GirProperty,
    jsName: string,
): MetaDocEntry => ({
    name: defaultPropName(jsName),
    meta: [
        `\`${renderDocsType(context.library, property.type, false)}\``,
        ...deprecationMeta(property.annotations),
        ...(owner.origin === undefined ? [] : [`from \`${owner.origin}\``]),
    ].join(" · "),
    doc: defaultPropDoc(jsName),
    notes: specNotes(annotationSpec(ownerLinks(context, owner), property.annotations)),
});

const propertyAccessorSetup = (context: ElementPageContext, owner: MemberOwner): PropertyAccessorSetup => {
    const signatureContext = elementSignatureContext(owner.namespace, context.library);
    const claimedNames = new Set(instanceMethodEntries(signatureContext, owner.klass).map((entry) => entry.name));

    return {
        context: signatureContext,
        claimedNames,
        inheritedNames:
            owner.origin === undefined ? ancestorClassMethodNames(signatureContext, owner.klass) : undefined,
    };
};

const hiddenPropertyAccessor = (setup: PropertyAccessorSetup, property: GirProperty): ResolvedAccessor | undefined => {
    const metadata = resolvePropertyMetadata(setup.context, property);
    const field = resolveAccessor({
        context: setup.context,
        property,
        claimedNames: setup.claimedNames,
        inheritedNames: setup.inheritedNames,
    });

    return metadata !== undefined && field === undefined ? metadata : undefined;
};

const handwrittenPropMeta = (prop: HandwrittenProp, owner: MemberOwner, constructOnly: readonly string[]): string =>
    [
        `\`${prop.type}\``,
        ...(constructOnly.includes(prop.name) ? ["construct-only"] : []),
        ...(owner.origin === undefined ? [] : [`from \`${owner.origin}\``]),
        ...(prop.notes.deprecated === undefined ? [] : ["deprecated"]),
    ].join(" · ");

const acceptedChildTypesDoc = (context: ElementPageContext, owner: MemberOwner): string => {
    if (owner.glibName === undefined) {
        return "";
    }

    const accepted = acceptedChildTypesFor(owner.glibName);

    if (accepted.length === 0) {
        return "";
    }

    const labels = accepted.map((name) => glibLabel(context, name));
    const typeList =
        labels.length === 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} or ${labels.at(-1) ?? ""}`;

    return (
        "This remains a React `ReactNode` slot, so fragments, arrays, conditionals, and nullish values work " +
        `normally. Each GTKX element rendered into it must create ${typeList} or a subtype.`
    );
};

const commentBlocks = ({ doc, notes }: DocComment): string[] => [
    ...(doc.length === 0 ? [] : [doc]),
    ...noteBlocks(notes),
];

const propTypeShapeDoc = (shape: PropTypeShape): string =>
    [
        `**\`${shape.name}\` fields**`,
        ...commentBlocks(shape),
        shape.fields
            .map((field) => {
                const signature = `\`${field.name}${field.isOptional ? "?" : ""}: ${field.type}\``;
                const item = field.doc.length === 0 ? `- ${signature}` : `- ${signature}: ${field.doc}`;

                return [item, ...noteBlocks(field.notes)].join("\n\n").replaceAll(LINE_START_IN_ITEM, "\n  ");
            })
            .join("\n"),
    ].join("\n\n");

const handwrittenPropEntry = (
    context: ElementPageContext,
    owner: MemberOwner,
    prop: HandwrittenProp,
    constructOnly: readonly string[],
): MetaDocEntry => {
    const childTypesDoc = prop.name === "children" ? acceptedChildTypesDoc(context, owner) : "";
    const doc = [prop.doc, childTypesDoc, ...prop.shapes.map(propTypeShapeDoc)]
        .filter((part) => part.length > 0)
        .join("\n\n");

    return {
        name: prop.name,
        meta: handwrittenPropMeta(prop, owner, constructOnly),
        doc,
        notes: prop.notes,
    };
};

const handwrittenPropEntries = (
    context: ElementPageContext,
    owner: MemberOwner,
    seen: Set<string>,
    omitted: string[],
): MetaDocEntry[] => {
    const declared = owner.glibName === undefined ? undefined : elementPropTypeFor(owner.glibName);

    if (declared === undefined) {
        return [];
    }

    const entries: MetaDocEntry[] = [];
    const props = (context.handwrittenProps.get(declared.type)?.props ?? []).filter(
        (prop) => !omitted.includes(prop.name),
    );

    for (const prop of props) {
        if (seen.has(prop.name)) {
            continue;
        }

        seen.add(prop.name);
        entries.push(handwrittenPropEntry(context, owner, prop, declared.constructOnly ?? []));
    }

    return entries;
};

const propJsName = (
    property: GirProperty,
    owner: MemberOwner,
    seen: Set<string>,
    element: string,
): string | undefined => {
    const jsName = toCamelIdentifier(property.name);

    if (seen.has(jsName) || isOmittedProp(owner.glibName, jsName) || isOmittedProp(element, jsName)) {
        return undefined;
    }

    seen.add(jsName);

    return jsName;
};

const ownerPropEntries = (
    context: ElementPageContext,
    owner: MemberOwner,
    seen: Set<string>,
    element: string,
): MetaDocEntry[] => {
    const omitted = owner.glibName === element ? [] : omittedPropKeysFor(element);
    const entries: MetaDocEntry[] = [...handwrittenPropEntries(context, owner, seen, omitted)];
    const setup = propertyAccessorSetup(context, owner);

    for (const property of owner.klass.properties) {
        const jsName = propJsName(property, owner, seen, element);

        if (jsName === undefined || !isEmittableProperty(context.library, property)) {
            continue;
        }

        entries.push(
            propertyEntry({
                context,
                owner,
                property,
                jsName,
                hiddenAccessor: hiddenPropertyAccessor(setup, property),
            }),
        );

        if (isControlledProp(owner.glibName, jsName)) {
            entries.push(defaultPropEntry(context, owner, property, jsName));
        }
    }

    return entries;
};

const inheritedChildrenProp = (entry: GlibNamedClass, context: ElementPageContext): HandwrittenProp | undefined => {
    for (const ancestor of ancestorChain(context.library, entry.klass, entry.namespace.name)) {
        const glibName = getGlibName(ancestor.klass);
        const declared = glibName === undefined ? undefined : elementPropTypeFor(glibName);
        const props = declared === undefined ? undefined : context.handwrittenProps.get(declared.type)?.props;
        const children = props?.find((prop) => prop.name === "children");

        if (children !== undefined) {
            return children;
        }
    }

    return undefined;
};

const inheritedChildrenEntries = (
    entry: GlibNamedClass,
    context: ElementPageContext,
    seen: Set<string>,
): MetaDocEntry[] => {
    if (seen.has("children") || acceptedChildTypesFor(entry.glibName).length === 0) {
        return [];
    }

    const children = inheritedChildrenProp(entry, context);

    if (children === undefined) {
        return [];
    }

    seen.add(children.name);
    const owner = elementOwner(entry);

    return [handwrittenPropEntry(context, owner, children, [])];
};

const propertyEntries = (entry: GlibNamedClass, context: ElementPageContext, seen: Set<string>): MetaDocEntry[] => {
    const entries: MetaDocEntry[] = [];

    for (const owner of memberOwners(entry, context)) {
        entries.push(...ownerPropEntries(context, owner, seen, entry.glibName));
    }

    for (const [property, jsName] of inheritedControlledProperties(context.library, entry.klass, entry.namespace)) {
        entries.push(defaultPropEntry(context, elementOwner(entry), property, jsName));
    }

    entries.push(...inheritedChildrenEntries(entry, context, seen));

    return entries;
};

const lazyPropsNotes = (lazyOmitted: string[]): string[] => {
    if (lazyOmitted.length === 0) {
        return [];
    }

    const names = lazyOmitted.map((name) => `\`${name}\``).join(", ");

    return [`The parent container creates this object, so its construct-only props are not accepted: ${names}.`];
};

const LAZY_CHILDREN_ENTRY: MetaDocEntry = {
    name: LAZY_CHILDREN_PROP.name,
    meta: `\`${LAZY_CHILDREN_PROP.type}\``,
    doc: LAZY_CHILDREN_PROP.doc,
};

const propsTypeBlocks = (entry: GlibNamedClass, context: ElementPageContext): string[] =>
    memberOwners(entry, context).flatMap(({ glibName }) => {
        const declared = glibName === undefined ? undefined : context.handwrittenProps.get(glibName);

        return declared === undefined ? [] : commentBlocks(declared);
    });

const propsSection = (entry: GlibNamedClass, context: ElementPageContext, selfType: string): string[] => {
    const lazyOmitted = context.lazyOmittedProps.get(entry.glibName);
    const seen: Set<string> = new Set(lazyOmitted === undefined ? [] : [...lazyOmitted, LAZY_CHILDREN_PROP.name]);
    const lazyEntries = lazyOmitted === undefined ? [] : [LAZY_CHILDREN_ENTRY];
    const entries = [...lazyEntries, ...propertyEntries(entry, context, seen)];

    const omitted = omittedPropNamesFor(entry.glibName).map((name) => `\`${name}\``);
    const omissionNote = [
        ...(omitted.length === 0
            ? []
            : [
                  `GIR props omitted from this element: ${omitted.join(", ")}. ` +
                      "Their notify handlers are omitted too; configured props can replace them.",
              ]),
        ...lazyPropsNotes(lazyOmitted ?? []),
    ];
    const intro = [
        `\`ref\` receives the \`${selfType}\` instance.`,
        "Every readable property also has an `onNotify<Prop>` handler prop called with the new value " +
            "when the property changes.",
        "Props inherited from ancestor elements are documented on their own pages.",
    ].join(" ");

    const leading = ["## Props", ...propsTypeBlocks(entry, context), intro, ...omissionNote];

    return entries.length === 0 ? leading : [...leading, ...sortedMetaBlocks(entries)];
};

const ownerSignalEntries = (
    context: ElementPageContext,
    owner: MemberOwner,
    selfType: string,
    seen: Set<string>,
): OriginSignatureEntry[] => {
    const entries: OriginSignatureEntry[] = [];

    for (const signal of owner.klass.signals) {
        const name = signalHandlerName(signal.name);

        if (seen.has(name)) {
            continue;
        }

        seen.add(name);

        if (!isEmittableSignal(context.library, signal)) {
            continue;
        }

        const tags = signalTags(ownerLinks(context, owner), context.library, signal, true);

        entries.push({
            name,
            signature: renderDocsSignalSignature(context.library, signal, selfType),
            doc: docMarkdown(tags.links, signal.doc, tags.identifiers),
            notes: specNotes(tags),
            origin: owner.origin,
        });
    }

    return entries;
};

const signalsSection = (entry: GlibNamedClass, context: ElementPageContext, selfType: string): string[] => {
    const seen: Set<string> = new Set();
    const entries: OriginSignatureEntry[] = [];

    for (const owner of memberOwners(entry, context)) {
        entries.push(...ownerSignalEntries(context, owner, selfType, seen));
    }

    if (entries.length === 0) {
        return [];
    }

    return ["## Signals", ...originSignatureBlocks(entries)];
};

const memberSectionBlocks = (entry: GlibNamedClass, context: ElementPageContext, sections: MemberSection[]): string[] =>
    withMembers(
        withMembers(
            sections,
            bindingMembersFor(elementSignatureContext(entry.namespace, context.library), {
                kind: "class",
                klass: entry.klass,
            }),
        ),
        overrideMembersFor(context.overrideMembers, entry.namespace.name, sanitizeTypeIdentifier(entry.klass.name)),
    ).flatMap(sectionBlocks);

const methodsSection = (entry: GlibNamedClass, context: ElementPageContext, selfType: string): string[] => {
    const entries = instanceMethodEntries(elementSignatureContext(entry.namespace, context.library), entry.klass);
    const importPath = `@gtkx/gi/${namespaceDirectory(entry.namespace)}`;

    const intro =
        `Methods are called on the \`${selfType}\` instance, obtained with the \`ref\` prop or ` +
        `imported from \`${importPath}\`. Methods inherited from ancestors are documented on their own pages.`;

    return memberSectionBlocks(entry, context, [
        { kind: "method", title: "## Methods", intro, members: signatureMembers(entries) },
    ]);
};

const staticMethodsSection = (entry: GlibNamedClass, context: ElementPageContext, selfType: string): string[] => {
    const importPath = `@gtkx/gi/${namespaceDirectory(entry.namespace)}`;
    const siblings = [...entry.klass.constructors, ...entry.klass.functions];
    const signatureContext = elementSignatureContext(entry.namespace, context.library);

    return memberSectionBlocks(entry, context, [
        {
            kind: "constructor",
            ...staticSection({
                title: "## Constructors",
                intro: `Constructors are called on \`${selfType}\`, imported from \`${importPath}\`.`,
                context: signatureContext,
                callables: entry.klass.constructors,
                siblings,
                returnTypeOverride: sanitizeTypeIdentifier(entry.klass.name),
            }),
        },
        {
            kind: "staticMethod",
            ...staticSection({
                title: "## Static methods",
                intro: `Static methods are called on \`${selfType}\`, imported from \`${importPath}\`.`,
                context: signatureContext,
                callables: entry.klass.functions,
                siblings,
            }),
        },
    ]);
};

const gtkxNotes = (entry: GlibNamedClass): string[] => {
    if (entry.glibName !== "AdwApplication") {
        return [];
    }

    return [
        "> **GTKX JSX:** The automatic `shortcuts-dialog.ui` behavior described above does not apply to " +
            "GTKX applications because JSX is the interface definition and GTKX does not load `.ui` " +
            "definitions. Define the action, accelerator, and `AdwShortcutsDialog` in JSX as shown in " +
            "[Menus, Accelerators, and Shortcuts](https://gtkx.dev/v2/tutorial/actions-menus-shortcuts).",
    ];
};

const indented = (lines: string[]): string[] => lines.map((line) => `    ${line}`);

const placementExample = ({ container, slot, element, props }: ChildPlacement): string => {
    const child = [`<${element} ${props}>`, ...indented(["<GtkLabel>Text</GtkLabel>"]), `</${element}>`];
    const lines =
        slot === undefined
            ? [`<${container}>`, ...indented(child), `</${container}>`]
            : [`<${container}`, ...indented([`${slot}={`, ...indented(child), "}"]), "/>"];

    return ["```tsx", ...lines, "```"].join("\n");
};

const placementSection = (entry: GlibNamedClass, context: ElementPageContext): string[] => {
    const placement = CHILD_PLACEMENTS.find(
        ({ container, element }) => container === entry.glibName || element === entry.glibName,
    );

    if (placement === undefined) {
        return [];
    }

    const intro =
        placement.container === entry.glibName
            ? `Wrap a child in ${glibLabel(context, placement.element)} to set the properties the container keeps for it:`
            : `Wrap a child of ${glibLabel(context, placement.container)} in this element:`;

    return ["## Children", intro, placementExample(placement)];
};

const unmountableNote = (library: Library, entry: GlibNamedClass): string[] => {
    if (isMountableElement(library, entry)) {
        return [];
    }

    return isProvidedElement(library, entry)
        ? [
              `\`${entry.glibName}\` does not export a renderable JSX component: only its library creates a ` +
                  "working instance.",
          ]
        : [
              `Abstract base: \`${entry.glibName}Props\` supplies inherited props for concrete elements. ` +
                  `\`${entry.glibName}\` does not export a renderable JSX component.`,
          ];
};

const renderElementPage = (entry: GlibNamedClass, context: ElementPageContext): string => {
    const selfType = qualifiedClassName(entry.namespace.name, entry.klass.name);
    const links = elementDocLinksFor(context.library, entry.namespace);

    return joinSections([
        frontmatter(entry, links),
        `# ${entry.glibName}`,
        docMarkdown(links, entry.klass.doc),
        ...gtkxNotes(entry),
        ...annotationNotes(links, entry.klass.annotations),
        ...unmountableNote(context.library, entry),
        importBlock(context.library, entry),
        ...placementSection(entry, context),
        ...hierarchySection(entry, context),
        ...staticMethodsSection(entry, context, selfType),
        ...propsSection(entry, context, selfType),
        ...signalsSection(entry, context, selfType),
        ...methodsSection(entry, context, selfType),
    ]);
};

export { renderElementPage, type ElementPageContext };
