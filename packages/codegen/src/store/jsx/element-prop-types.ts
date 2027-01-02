import type { GirAnnotations } from "../../gir/annotations.js";
import { girConstructOnlyPropNames } from "./element-construct-only.js";
import { configuredConstructOnlyPropsFor } from "./element-prop-imports.js";
import { getChain, type GirIndex, type GirTypeEntry } from "./gir-index.js";
import { getGlibName } from "./intrinsic-elements.js";
import { isOmittedProp } from "./omitted-props.js";

type LazyElementSpec = {
    element: string;
    typeName: string;
    typeSource: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    namespaceName: string;
    className: string;
};

const lazyElementNames: Set<string> = new Set();

const LAZY_CHILDREN_PROP = {
    name: "children",
    type: "ReactNode",
    doc:
        "The widget the parent container attaches, creating this element's object for it. Another outermost widget " +
        "gets a new object, so put content that changes its outermost widget inside an `AdwBin`. Page elements do so " +
        "themselves with the `v3PageContainers` future flag.",
};

const setLazyElements = (names: string[]): void => {
    lazyElementNames.clear();

    for (const name of names) {
        lazyElementNames.add(name);
    }
};

const isLazyElement = (glibName: string | undefined): boolean =>
    glibName !== undefined && lazyElementNames.has(glibName);

const lazyOmittedPropNames = (context: GirIndex, element: string, entry: GirTypeEntry): string[] => {
    const supported = new Set(configuredConstructOnlyPropsFor(element, [element]));

    return girConstructOnlyPropNames(context, entry).filter(
        (name) => !supported.has(name) && !isOmittedProp(element, name),
    );
};

const createLazyElementSpec = (context: GirIndex, element: string, entry: GirTypeEntry): LazyElementSpec => {
    const typeName = `${element}ElementProps`;
    const baseName = getGlibName(entry.klass) ?? element;
    const omitted = lazyOmittedPropNames(context, element, entry);
    const omitUnion = omitted.map((name) => JSON.stringify(name)).join(" | ");
    const base = omitted.length === 0 ? `${baseName}Props` : `Omit<${baseName}Props, ${omitUnion}>`;
    const { name, type, doc } = LAZY_CHILDREN_PROP;

    return {
        element,
        typeName,
        typeSource: `export type ${typeName} = ${base} & { /** ${doc} */ ${name}?: ${type} };`,
        doc: entry.klass.doc,
        annotations: entry.klass.annotations,
        namespaceName: entry.namespace.name,
        className: entry.klass.name,
    };
};

const lazyEntries = (context: GirIndex, lazyElements: string[]): [string, GirTypeEntry][] => {
    const lazy = new Set(lazyElements);

    return [...context.index].filter(
        ([, entry]) =>
            !entry.isInterface &&
            !entry.klass.isAbstract &&
            getChain(context, entry).some((klass) => lazy.has(getGlibName(klass) ?? "")),
    );
};

const lazyElementSpecs = (context: GirIndex, lazyElements: string[]): Map<string, LazyElementSpec[]> => {
    const specs: Map<string, LazyElementSpec[]> = new Map();

    for (const [element, entry] of lazyEntries(context, lazyElements)) {
        const list = specs.get(entry.namespace.name) ?? [];
        list.push(createLazyElementSpec(context, element, entry));
        specs.set(entry.namespace.name, list);
    }

    return specs;
};

const lazyOmittedProps = (context: GirIndex, lazyElements: string[]): Map<string, string[]> =>
    new Map(
        lazyEntries(context, lazyElements).map(([element, entry]) => [
            element,
            lazyOmittedPropNames(context, element, entry),
        ]),
    );

export { LAZY_CHILDREN_PROP, isLazyElement, lazyElementSpecs, lazyOmittedProps, setLazyElements, type LazyElementSpec };
