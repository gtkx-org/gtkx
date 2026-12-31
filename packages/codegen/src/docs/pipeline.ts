import type { FutureOptions } from "@gtkx/config";
import type { ControlledProp } from "@gtkx/config/elements";
import { sortStringsBy } from "@gtkx/utils";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
    computeDocsFingerprint,
    type DocsFingerprintInput,
    FINGERPRINT_FILENAME,
    type GiInputs,
    isDocsOutputFresh,
} from "../fingerprint.js";
import { Library, resolveBindingFlags } from "../gir/library.js";
import { namespaceDirectory } from "../gir/namespace.js";
import { arrayGuard, hasFields, isString } from "../guards.js";
import { readJsonFile } from "../json.js";
import { relativeModules } from "../react/element-config.js";
import { elementDocLinksFor } from "../store/gi/doc-links.js";
import { setAcceptedChildTypes } from "../store/jsx/accepted-child-types.js";
import { type ElementProps, setElementProps } from "../store/jsx/element-prop-imports.js";
import { lazyOmittedProps, setLazyElements } from "../store/jsx/element-prop-types.js";
import { isMountableElement } from "../store/jsx/generated-elements.js";
import { buildGirIndex } from "../store/jsx/gir-index.js";
import { collectIntrinsicElementClasses, type GlibNamedClass } from "../store/jsx/intrinsic-elements.js";
import { type OmittedProps, setOmittedProps } from "../store/jsx/omitted-props.js";
import { setControlledProps } from "../store/jsx/props.js";
import { type ElementPageContext, renderElementPage } from "./element-page.js";
import { createPropsCatalog, type PropsCatalog } from "./handwritten-props.js";
import { overrideMembers } from "./override-members.js";
import { freshDeclarationDir } from "./props-program.js";
import { elementSlug, firstSentence, namespaceOrder } from "./render.js";

type DocsElementLink = {
    text: string;
    link: string;
};

type DocsNamespace = {
    name: string;
    directory: string;
    link: string;
    elements: DocsElementLink[];
};

type DocsLinkStyle = "url" | "file";

type DocsOptions = {
    libraries: string[];
    girPath: string[];
    outDir: string;
    resolveFrom?: string;
    declarationDir?: string;
    basePath?: string;
    linkStyle?: DocsLinkStyle;
    props?: ElementProps;
    omittedProps?: OmittedProps;
    acceptedChildTypes?: Record<string, string[]>;
    lazyElements?: string[];
    controlledProps?: Record<string, Record<string, ControlledProp>>;
    future?: FutureOptions | undefined;
    isForced?: boolean;
};

type DocsManifest = {
    generator: string;
    namespaces: DocsNamespace[];
};

type GeneratedDocs = {
    pages: { path: string; content: string }[];
    namespaces: DocsNamespace[];
};

type Page = { path: string; content: string };
type NamespacePages = { docs: DocsNamespace; pages: Page[] };

type DocsResult = {
    isRegenerated: boolean;
    namespaces: DocsNamespace[];
};

const MANIFEST_FILENAME = "manifest.json";
const MANIFEST_GENERATOR = "gtkx-docs";
const ROOT_INDEX_FILENAME = "index.md";
const DEFAULT_BASE_PATH = "/reference";

const namespaceIndexPage = (
    namespace: DocsNamespace,
    entries: GlibNamedClass[],
    linkByGlibName: ReadonlyMap<string, string>,
    library: Library,
): string => {
    const rows = (elements: GlibNamedClass[]): string[] =>
        elements.map((entry) => {
            const link = linkByGlibName.get(entry.glibName) ?? "";
            const links = elementDocLinksFor(library, entry.namespace);
            const description = firstSentence(links, entry.klass.doc).replaceAll("|", String.raw`\|`);

            return `| [${entry.glibName}](${link}) | ${description} |`;
        });

    const elements = entries.filter((entry) => isMountableElement(library, entry));
    const bases = entries.filter((entry) => !isMountableElement(library, entry));
    const description = `Reference pages for JSX elements and inherited base props in the ${namespace.name} namespace.`;

    return [
        "---",
        `description: ${JSON.stringify(description)}`,
        "---",
        "",
        `# ${namespace.name} elements`,
        "",
        `Elements in this namespace are imported from \`@gtkx/jsx/${namespace.directory}\`; the matching ` +
            `classes, enums, and functions are imported from \`@gtkx/gi/${namespace.directory}\`.`,
        "",
        "| Element | Description |",
        "| --- | --- |",
        ...rows(elements),
        ...(bases.length === 0
            ? []
            : [
                  "",
                  "## Abstract bases",
                  "",
                  "These types supply inherited props and metadata, without exporting JSX components.",
                  "",
                  "| Base | Description |",
                  "| --- | --- |",
                  ...rows(bases),
              ]),
        "",
    ].join("\n");
};

const fileIndexPage = (namespaces: DocsNamespace[], libraries: string[]): string => {
    const rows = namespaces.map(
        (ns) => `| ${ns.name} | \`@gtkx/jsx/${ns.directory}\` | ${String(ns.elements.length)} | ${ns.link} |`,
    );

    const librariesList = libraries.map((library) => `\`${library}\``).join(", ");

    return [
        "# Element reference",
        "",
        `Every JSX element generated from ${librariesList} by \`gtkx codegen\` has a page here, regenerated ` +
            "whenever the GIR libraries or the project's element configuration change. These pages describe " +
            "this project's bindings exactly, so they are the authority on props, signals, and method signatures.",
        "",
        "Abstract base pages document the props inherited by concrete elements; these base types cannot " +
            "be rendered themselves.",
        "",
        "Every path here is from the project root, ready to read as-is.",
        "",
        "One page per element, at `<namespace>/<element>.md`, where the element file name is its class name in " +
            "kebab-case without the namespace prefix: `AdwHeaderBar` is `adw/header-bar.md`, `GtkButton` is " +
            "`gtk/button.md`. Read a page directly by that path rather than searching for it.",
        "",
        "Each page lists the element's props (GObject properties plus what GTKX adds, with types and defaults), " +
            "its signals as `on<Signal>` handler props with exact signatures, static methods on the matching GI class, " +
            "and the instance methods reachable through `ref`.",
        "",
        "| Namespace | Import | Elements | Index |",
        "| --- | --- | --- | --- |",
        ...rows,
        "",
    ].join("\n");
};

const rootIndexPage = (namespaces: DocsNamespace[], libraries: string[], linkStyle: DocsLinkStyle): string => {
    if (linkStyle === "file") {
        return fileIndexPage(namespaces, libraries);
    }

    const rows = namespaces.map(
        (ns) => `| [${ns.name}](${ns.link}) | \`@gtkx/jsx/${ns.directory}\` | ${String(ns.elements.length)} |`,
    );

    const librariesList = libraries.map((library) => `\`${library}\``).join(", ");

    return [
        "---",
        'description: "Generated reference documentation for every JSX element in this project\'s GIR libraries."',
        "---",
        "",
        "# Element Reference",
        "",
        "This reference documents every JSX element generated from the GObject-Introspection data for " +
            `${librariesList}, together with the namespaces they pull in. It is produced by \`gtkx docs\` ` +
            "using the same pipeline that generates the `@gtkx/jsx` and `@gtkx/gi` bindings, so every page " +
            "matches the types your editor sees.",
        "",
        "Abstract base pages document inherited props without offering a renderable JSX component.",
        "",
        "Each element page lists:",
        "",
        "- **Props** derived from GObject properties, plus the element props GTKX adds (such as `children` " +
            "and named slots), with types, defaults, and upstream documentation.",
        "- **Signals** as `on<Signal>` handler props with their exact handler signatures.",
        "- **Constructors** and **static methods** available on the matching class from `@gtkx/gi/<namespace>`.",
        "- **Methods** available on the underlying instance through the `ref` prop.",
        "",
        "## Namespaces",
        "",
        "| Namespace | Import | Elements |",
        "| --- | --- | --- |",
        ...rows,
        "",
    ].join("\n");
};

const groupElementsByNamespace = (elements: GlibNamedClass[]): Map<string, GlibNamedClass[]> => {
    const byNamespace: Map<string, GlibNamedClass[]> = new Map();

    for (const entry of elements) {
        const list = byNamespace.get(entry.namespace.name) ?? [];
        list.push(entry);
        byNamespace.set(entry.namespace.name, list);
    }

    return byNamespace;
};

const buildElementLinks = (
    elements: GlibNamedClass[],
    basePath: string,
    linkStyle: DocsLinkStyle,
): Map<string, string> => {
    const linkByGlibName: Map<string, string> = new Map();
    const suffix = linkStyle === "file" ? ".md" : "";

    for (const entry of elements) {
        const directory = namespaceDirectory(entry.namespace);
        const link = `${basePath}/${directory}/${elementSlug(entry.klass.name)}${suffix}`;

        if (linkByGlibName.values().some((existing) => existing === link)) {
            throw new Error(`Docs page slug collision for ${entry.glibName} at ${link}`);
        }

        linkByGlibName.set(entry.glibName, link);
    }

    return linkByGlibName;
};

const isEntryInsideOutDir = (value: string): boolean =>
    value.length > 0 && value !== "." && value !== ".." && !value.includes("/") && !value.includes("\\");

const isChildEntry = (value: unknown): value is string => isString(value) && isEntryInsideOutDir(value);

const ownedEntry = (entry: string, source: string): string => {
    if (isEntryInsideOutDir(entry)) {
        return entry;
    }

    throw new Error(
        `Refusing to generate documentation outside the output directory: ${source} maps to \`${entry}\`, ` +
            "which is not an entry inside it. The GIR that declares it is malformed.",
    );
};

const elementPagePath = (directory: string, entry: GlibNamedClass): string => {
    const slug = ownedEntry(elementSlug(entry.klass.name), `the element ${entry.glibName}`);

    return `${directory}/${slug}.md`;
};

const namespacePages = (input: {
    name: string;
    elements: GlibNamedClass[];
    basePath: string;
    linkStyle: DocsLinkStyle;
    linkByGlibName: Map<string, string>;
    pageContext: ElementPageContext;
}): NamespacePages => {
    const { name, elements, basePath, linkStyle, linkByGlibName, pageContext } = input;
    const directory = ownedEntry(namespaceDirectory({ name }), `the GIR namespace ${name}`);

    const docs: DocsNamespace = {
        name,
        directory,
        link: linkStyle === "file" ? `${basePath}/${directory}/index.md` : `${basePath}/${directory}/`,
        elements: elements
            .filter((entry) => isMountableElement(pageContext.library, entry))
            .map((entry) => ({
                text: entry.glibName,
                link: linkByGlibName.get(entry.glibName) ?? "",
            })),
    };

    const pages: Page[] = elements.map((entry) => ({
        path: elementPagePath(directory, entry),
        content: renderElementPage(entry, pageContext),
    }));

    pages.push({
        path: `${directory}/index.md`,
        content: namespaceIndexPage(docs, elements, linkByGlibName, pageContext.library),
    });

    return { docs, pages };
};

const generatePages = (input: {
    options: DocsOptions;
    basePath: string;
    linkStyle: DocsLinkStyle;
    library: Library;
    props: PropsCatalog;
    lazyElements: string[];
}): GeneratedDocs => {
    const { options, basePath, linkStyle, library, props, lazyElements } = input;
    const intrinsicElements = collectIntrinsicElementClasses(library);
    const byNamespace = groupElementsByNamespace(intrinsicElements);
    const linkByGlibName = buildElementLinks(intrinsicElements, basePath, linkStyle);

    const pageContext: ElementPageContext = {
        library,
        linkFor: (glibName) => linkByGlibName.get(glibName),
        handwrittenProps: props.byType,
        lazyOmittedProps: lazyOmittedProps(buildGirIndex(library), lazyElements),
        overrideMembers: overrideMembers([...library.namespaces.values()]),
    };

    const pages: Page[] = [];
    const namespaces: DocsNamespace[] = [];
    const orderedNames = sortStringsBy(byNamespace.keys(), namespaceOrder);

    for (const name of orderedNames) {
        const elements = sortStringsBy(byNamespace.get(name) ?? [], (entry) => entry.glibName);
        const result = namespacePages({ name, elements, basePath, linkStyle, linkByGlibName, pageContext });
        pages.push(...result.pages);
        namespaces.push(result.docs);
    }

    pages.push({ path: ROOT_INDEX_FILENAME, content: rootIndexPage(namespaces, options.libraries, linkStyle) });

    return { pages, namespaces };
};

const isGeneratorTag = (value: unknown): value is string => value === MANIFEST_GENERATOR;

const isDocsElementLink = (value: unknown): value is DocsElementLink =>
    hasFields<DocsElementLink>(value, { text: isString, link: isString });

const isDocsNamespace = (value: unknown): value is DocsNamespace =>
    hasFields<DocsNamespace>(value, {
        name: isString,
        directory: isChildEntry,
        link: isString,
        elements: arrayGuard(isDocsElementLink),
    });

const isDocsManifest = (value: unknown): value is DocsManifest =>
    hasFields<DocsManifest>(value, { generator: isGeneratorTag, namespaces: arrayGuard(isDocsNamespace) });

const readDocsManifest = (manifestPath: string): DocsManifest | undefined => {
    const parsed = readJsonFile(manifestPath);

    return isDocsManifest(parsed) ? parsed : undefined;
};

const outDirRefusal = (outDir: string, reason: string): Error =>
    new Error(
        `Refusing to generate documentation into ${outDir}: ${reason}. Set the output directory to an ` +
            "empty directory or at one gtkx generated, or remove it yourself first.",
    );

const giInputs = (options: DocsOptions, girFiles: string[], typelibFiles: string[]): GiInputs => ({
    girFiles,
    typelibFiles,
    libraries: options.libraries,
    girPath: options.girPath,
    storeVersion: undefined,
    future: resolveBindingFlags(options.future),
});

const assertOwnedOutDir = (options: DocsOptions, manifest: DocsManifest | undefined): void => {
    const stats = statSync(options.outDir, { throwIfNoEntry: false });

    if (stats === undefined) {
        return;
    }

    if (!stats.isDirectory()) {
        throw outDirRefusal(options.outDir, "it already exists and is not a directory");
    }

    if (manifest !== undefined || readdirSync(options.outDir).length === 0) {
        return;
    }

    throw outDirRefusal(
        options.outDir,
        `it is not empty and holds no ${MANIFEST_FILENAME} written by \`gtkx docs\`, ` +
            "so its contents are not gtkx's to replace",
    );
};

const clearOutDir = (outDir: string, manifest: DocsManifest | undefined): void => {
    if (manifest === undefined) {
        return;
    }

    const entries = [
        ...manifest.namespaces.map((namespace) => namespace.directory),
        ROOT_INDEX_FILENAME,
        MANIFEST_FILENAME,
        FINGERPRINT_FILENAME,
    ];

    for (const entry of entries) {
        rmSync(join(outDir, entry), { recursive: true, force: true });
    }
};

const cachedDocsResult = (
    options: DocsOptions,
    manifest: DocsManifest | undefined,
    input: DocsFingerprintInput,
): DocsResult | undefined => {
    if (manifest === undefined || options.isForced === true) {
        return undefined;
    }

    if (!isDocsOutputFresh(options.outDir, giInputs(options, [], []), input)) {
        return undefined;
    }

    return { isRegenerated: false, namespaces: manifest.namespaces };
};

const writePages = (outDir: string, pages: Page[]): void => {
    for (const page of pages) {
        const target = join(outDir, page.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, page.content);
    }
};

const docsFingerprintInput = (options: DocsOptions): DocsFingerprintInput => {
    const resolveFrom = resolve(options.resolveFrom ?? process.cwd());

    return {
        resolveFrom,
        basePath: (options.basePath ?? DEFAULT_BASE_PATH).replace(/(?<!\/)\/+$/, ""),
        linkStyle: options.linkStyle ?? "url",
        props: relativeModules(options.props ?? {}, resolveFrom),
        omittedProps: options.omittedProps ?? {},
        acceptedChildTypes: options.acceptedChildTypes ?? {},
        lazyElements: options.lazyElements ?? [],
        controlledProps: options.controlledProps ?? {},
    };
};

const writeDocs = (options: DocsOptions): DocsResult => {
    const linkStyle = options.linkStyle ?? "url";
    const input = docsFingerprintInput(options);
    setElementProps(input.props);
    setOmittedProps(input.omittedProps, resolveBindingFlags(options.future));
    setAcceptedChildTypes(input.acceptedChildTypes);
    setLazyElements(input.lazyElements);
    setControlledProps(input.controlledProps);
    const manifestPath = join(options.outDir, MANIFEST_FILENAME);
    const previous = readDocsManifest(manifestPath);
    const cached = cachedDocsResult(options, previous, input);

    if (cached !== undefined) {
        return cached;
    }

    assertOwnedOutDir(options, previous);
    const library = Library.load(options.libraries, options.girPath, options.future);

    const props = createPropsCatalog({
        library,
        props: input.props,
        resolveFrom: input.resolveFrom,
        declarationDir:
            options.declarationDir ??
            freshDeclarationDir(input.resolveFrom, giInputs(options, library.girFiles, library.typelibFiles)),
    });

    const { pages, namespaces } = generatePages({
        options,
        basePath: input.basePath,
        linkStyle,
        library,
        props,
        lazyElements: input.lazyElements,
    });

    clearOutDir(options.outDir, previous);
    mkdirSync(options.outDir, { recursive: true });
    const manifest: DocsManifest = { generator: MANIFEST_GENERATOR, namespaces };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    writePages(options.outDir, pages);

    const fingerprint = computeDocsFingerprint(
        giInputs(options, library.girFiles, library.typelibFiles),
        input,
        props.dependencies,
    );

    writeFileSync(join(options.outDir, FINGERPRINT_FILENAME), JSON.stringify(fingerprint));

    return { isRegenerated: true, namespaces };
};

const removeDocs = (outDir: string): void => {
    const manifest = readDocsManifest(join(outDir, MANIFEST_FILENAME));

    if (manifest === undefined) {
        return;
    }

    clearOutDir(outDir, manifest);

    if (readdirSync(outDir).length === 0) {
        rmSync(outDir, { recursive: true, force: true });
    }
};

export { removeDocs, writeDocs };
