import type { ModuleExport } from "@gtkx/config/elements";
import { sanitizeTypeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import type { Library } from "../../gir/library.js";
import type { GirNamespace } from "../../gir/namespace.js";
import type { DocLinks } from "../../writer/gtk-doc.js";
import type { ImportsBuilder } from "../../writer/imports.js";
import type { LazyElementSpec } from "./element-prop-types.js";
import { externalPackageFor } from "../../gir/external-namespaces.js";
import { elementDocLinksFor } from "../gi/doc-links.js";
import { getDoc } from "../gi/doc-spec.js";
import { factoryElementPropTypeFor } from "./element-prop-imports.js";
import { isMountableElement } from "./generated-elements.js";
import { ancestorGlibNames, type GlibNamedClass } from "./intrinsic-elements.js";

type ElementComponent = ModuleExport;
type ElementComponentOverrides = Record<string, ElementComponent>;

type ExportCollector = {
    imports: ImportsBuilder;
    exportedNames: Set<string>;
    exportLines: string[];
};

type CandidateExportOptions = {
    targetNamespace: GirNamespace;
    library: Library;
    virtualNames: Set<string>;
    intrinsicElements: GlibNamedClass[];
    components: Record<string, ElementComponent>;
};

const BUILTIN_COMPONENTS_MODULE = "@gtkx/react/internal";

const generateElementComponentsSection = (
    targetNamespace: GirNamespace,
    library: Library,
    options: {
        imports: ImportsBuilder;
        lazyElements: LazyElementSpec[];
        intrinsicElements: GlibNamedClass[];
        components: ElementComponentOverrides;
    },
): { source: string; exportedNames: Set<string> } => {
    const collector: ExportCollector = { imports: options.imports, exportedNames: new Set(), exportLines: [] };
    const lazyElements = options.lazyElements;
    const virtualNames = new Set(lazyElements.map((entry) => entry.element));

    collectCandidateExports(collector, {
        targetNamespace,
        library,
        virtualNames,
        intrinsicElements: options.intrinsicElements,
        components: options.components,
    });

    collectLazyElementExports(collector, lazyElements, elementDocLinksFor(library, targetNamespace));

    const source = collector.exportLines.join("\n\n");

    return { source, exportedNames: collector.exportedNames };
};

const appendCandidateExport = (
    collector: ExportCollector,
    candidate: GlibNamedClass,
    options: CandidateExportOptions,
): void => {
    const { targetNamespace, virtualNames } = options;

    if (candidate.namespace.name !== targetNamespace.name) {
        return;
    }

    if (virtualNames.has(candidate.glibName)) {
        return;
    }

    const line = renderCandidateExport(candidate, collector.imports, options);
    collector.exportLines.push(line);
    collector.exportedNames.add(candidate.glibName);
};

const collectCandidateExports = (collector: ExportCollector, options: CandidateExportOptions): void => {
    for (const candidate of options.intrinsicElements) {
        if (!isMountableElement(options.library, candidate)) {
            continue;
        }

        appendCandidateExport(collector, candidate, options);
    }
};

const collectLazyElementExports = (
    collector: ExportCollector,
    lazyElements: LazyElementSpec[],
    links: DocLinks,
): void => {
    for (const spec of lazyElements) {
        collector.imports.addNamed(BUILTIN_COMPONENTS_MODULE, "createElementComponent", false);
        collector.imports.addNamed("react", "ReactNode", true);

        const classRef = lazyClassRef(collector, spec);
        collector.exportLines.push(renderLazyElementExport(spec, classRef, links));
        collector.exportedNames.add(spec.element);
    }
};

const lazyClassRef = (collector: ExportCollector, spec: LazyElementSpec): string => {
    const alias = `${spec.namespaceName}$`;
    const specifier = externalPackageFor(spec.namespaceName) ?? `@gtkx/gi/${spec.namespaceName.toLowerCase()}`;
    collector.imports.addNamespace(specifier, alias, false);

    return `${alias}.${sanitizeTypeIdentifier(spec.className)}`;
};

const renderLazyElementExport = (spec: LazyElementSpec, classRef: string, links: DocLinks): string => {
    const doc = getDoc(links, spec);
    const args = [sourceStringLiteral(spec.element), classRef];

    const factory = `/* @__PURE__ */ createElementComponent(${args.join(", ")})`;
    const component = `${doc}export const ${spec.element}: (props: ${spec.typeName}) => ReactNode = ${factory};`;

    return `${doc}${spec.typeSource}\n\n${component}`;
};

/**
 * Renders the call that creates an element's component, applying a built-in `component`. An app's own is left to the
 * renderer, which applies it when the element first renders, so that its module can import the generated elements.
 */
const renderElementComponent = (
    imports: ImportsBuilder,
    component: ElementComponent | undefined,
    args: string,
): string => {
    if (component !== undefined && component.module !== BUILTIN_COMPONENTS_MODULE) {
        imports.addNamed("@gtkx/react", "createElementComponent", false, "createCustomElementComponent");

        return `/* @__PURE__ */ createCustomElementComponent(${args})`;
    }

    imports.addNamed(BUILTIN_COMPONENTS_MODULE, "createElementComponent", false);
    const element = `/* @__PURE__ */ createElementComponent(${args})`;

    if (component === undefined) {
        return element;
    }

    imports.addNamed(component.module, component.export, false);

    return `/* @__PURE__ */ ${component.export}(${element})`;
};

const renderCandidateExport = (
    candidate: GlibNamedClass,
    imports: ImportsBuilder,
    options: CandidateExportOptions,
): string => {
    const { library, components } = options;
    const { glibName, klass, namespace } = candidate;
    const ancestry = ancestorGlibNames(klass, namespace, library);
    const factoryProps = factoryElementPropTypeFor(glibName);
    const component = factoryProps === undefined ? resolveElementComponent(ancestry, components) : components[glibName];
    imports.addNamed("react", "ReactNode", true);

    const alias = `${namespace.name}$`;
    const specifier = externalPackageFor(namespace.name) ?? `@gtkx/gi/${namespace.name.toLowerCase()}`;
    imports.addNamespace(specifier, alias, false);
    const classRef = `${alias}.${sanitizeTypeIdentifier(klass.name)}`;
    const doc = getDoc(elementDocLinksFor(library, namespace), klass);

    const args = [sourceStringLiteral(glibName), classRef].join(", ");
    const element = renderElementComponent(imports, component, args);

    return `${doc}export const ${glibName}: (props: ${glibName}Props) => ReactNode = ${element};`;
};

const resolveElementComponent = (
    ancestry: string[],
    components: Record<string, ElementComponent>,
): ElementComponent | undefined => {
    for (const name of ancestry) {
        const found = components[name];

        if (found !== undefined && factoryElementPropTypeFor(name) === undefined) {
            return found;
        }
    }

    return undefined;
};

export { generateElementComponentsSection, type ElementComponentOverrides };
