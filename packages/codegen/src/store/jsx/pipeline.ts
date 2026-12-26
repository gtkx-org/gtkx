import type { ControlledProp } from "@gtkx/config/elements";
import { sortStringsBy } from "@gtkx/utils";
import type { Library } from "../../gir/library.js";
import { type GirNamespace, namespaceDirectory } from "../../gir/namespace.js";
import { ImportsBuilder } from "../../writer/imports.js";
import { type ElementComponentOverrides, generateElementComponentsSection } from "./element-components.js";
import { type ElementProps, setElementProps } from "./element-prop-imports.js";
import { type LazyElementSpec, lazyElementSpecs, setLazyElements } from "./element-prop-types.js";
import { collectGeneratedElements, type GeneratedElement } from "./generated-elements.js";
import { buildGirIndex } from "./gir-index.js";
import { collectIntrinsicElementClasses, type GlibNamedClass } from "./intrinsic-elements.js";
import { generateJsxSection } from "./jsx.js";
import { type OmittedProps, setOmittedProps } from "./omitted-props.js";
import { setControlledProps } from "./props.js";

type JsxNamespaceFile = {
    directory: string;
    source: string;
};

type JsxFiles = {
    namespaces: JsxNamespaceFile[];
    intrinsicElementCount: number;
    elements: GeneratedElement[];
};

type JsxGenerationOptions = {
    components?: ElementComponentOverrides;
    props?: ElementProps;
    omittedProps?: OmittedProps;
    lazyElements?: string[];
    controlledProps?: Record<string, Record<string, ControlledProp>>;
};

type NamespaceFilesOptions = {
    library: Library;
    girIndex: ReturnType<typeof buildGirIndex>;
    intrinsicElements: GlibNamedClass[];
    intrinsicElementByGlibName: Map<string, GlibNamedClass>;
    lazyByNamespace: Map<string, LazyElementSpec[]>;
    components: ElementComponentOverrides;
};

type JsxNamespaceContext = {
    girIndex: ReturnType<typeof buildGirIndex>;
    lazyElements: LazyElementSpec[];
    intrinsicElements: GlibNamedClass[];
    intrinsicElementByGlibName: Map<string, GlibNamedClass>;
    components: ElementComponentOverrides;
};

const generateJsxFiles = (library: Library, options: JsxGenerationOptions = {}): JsxFiles => {
    setElementProps(options.props ?? {});
    setOmittedProps(options.omittedProps ?? {}, library.future);
    setLazyElements(options.lazyElements ?? []);
    setControlledProps(options.controlledProps ?? {});
    const intrinsicElements = collectIntrinsicElementClasses(library);
    const intrinsicElementByGlibName = new Map(intrinsicElements.map((entry) => [entry.glibName, entry]));
    const girIndex = buildGirIndex(library);
    const lazyByNamespace = lazyElementSpecs(girIndex, options.lazyElements ?? []);

    const { namespaces, intrinsicElementCount } = generateNamespaceFiles({
        library,
        girIndex,
        intrinsicElements,
        intrinsicElementByGlibName,
        lazyByNamespace,
        components: options.components ?? {},
    });

    return { namespaces, intrinsicElementCount, elements: collectGeneratedElements(library, intrinsicElements) };
};

const orderedIntrinsicNamespaces = (intrinsicElements: GlibNamedClass[]): GirNamespace[] => {
    const namespacesWithIntrinsicElements: Map<string, GirNamespace> = new Map();

    for (const entry of intrinsicElements) {
        namespacesWithIntrinsicElements.set(entry.namespace.name, entry.namespace);
    }

    return sortStringsBy(namespacesWithIntrinsicElements.values(), (entry) => entry.name);
};

const generateNamespaceFiles = (
    options: NamespaceFilesOptions,
): { namespaces: JsxNamespaceFile[]; intrinsicElementCount: number } => {
    const { library, girIndex, intrinsicElements, intrinsicElementByGlibName, lazyByNamespace, components } = options;

    const namespaces: JsxNamespaceFile[] = [];
    let intrinsicElementCount = 0;

    for (const namespace of orderedIntrinsicNamespaces(intrinsicElements)) {
        const { source, count } = generateJsxNamespace(namespace, library, {
            girIndex,
            lazyElements: lazyByNamespace.get(namespace.name) ?? [],
            intrinsicElements,
            intrinsicElementByGlibName,
            components,
        });

        namespaces.push({ directory: namespaceDirectory(namespace), source });
        intrinsicElementCount += count;
    }

    return { namespaces, intrinsicElementCount };
};

const generateJsxNamespace = (
    targetNamespace: GirNamespace,
    library: Library,
    context: JsxNamespaceContext,
): { source: string; count: number } => {
    const { girIndex, lazyElements, intrinsicElements, intrinsicElementByGlibName, components } = context;
    const targetDirectory = namespaceDirectory(targetNamespace);
    const imports = new ImportsBuilder();
    imports.addSideEffect(`@gtkx/gi/${targetDirectory}`);

    const elementComponents = generateElementComponentsSection(targetNamespace, library, {
        imports,
        lazyElements,
        intrinsicElements,
        components,
    });

    const excludeNames: Set<string> = new Set(elementComponents.exportedNames);

    const { source: jsxSection, intrinsicCount } = generateJsxSection(targetNamespace, library, {
        excludeNames,
        imports,
        intrinsicElements,
        intrinsicElementByGlibName,
        girIndex,
    });

    const body = [imports.toSource().trimEnd(), "", jsxSection];

    if (elementComponents.source.length > 0) {
        body.push("", elementComponents.source);
    }

    const count = elementComponents.exportedNames.size + intrinsicCount;

    return { source: `${body.join("\n")}\n`, count };
};

export { generateJsxFiles, type JsxNamespaceFile };
