import { FLAGGED_REQUIRED_CONSTRUCT_PROPS, REQUIRED_CONSTRUCT_PROPS } from "@gtkx/config/elements";
import type { GirClass } from "../gir/class.js";
import type { Library } from "../gir/library.js";
import { ancestorChain } from "../gir/ancestry.js";
import { getGlibName } from "../store/jsx/intrinsic-elements.js";

type ConstructPropEntry = string | string[];

const ALL_REQUIRED_CONSTRUCT_PROPS: typeof REQUIRED_CONSTRUCT_PROPS = {
    ...REQUIRED_CONSTRUCT_PROPS,
    ...FLAGGED_REQUIRED_CONSTRUCT_PROPS,
};

const constructPropEntries = (
    library: Library,
    klass: GirClass,
    namespaceName: string,
    props: typeof REQUIRED_CONSTRUCT_PROPS,
): ConstructPropEntry[] =>
    [...ancestorChain(library, klass, namespaceName)].flatMap(
        ({ klass: ancestor }) => props[getGlibName(ancestor) ?? ""] ?? [],
    );

const propNames = (entries: ConstructPropEntry[]): Set<string> =>
    new Set(entries.filter((entry) => typeof entry === "string"));

const requiredConstructPropNames = (library: Library, klass: GirClass, namespaceName: string): Set<string> =>
    propNames(constructPropEntries(library, klass, namespaceName, ALL_REQUIRED_CONSTRUCT_PROPS));

const typedConstructPropNames = (library: Library, klass: GirClass, namespaceName: string): Set<string> => {
    const props = library.future.v3RequiredConstructProps ? ALL_REQUIRED_CONSTRUCT_PROPS : REQUIRED_CONSTRUCT_PROPS;

    return propNames(constructPropEntries(library, klass, namespaceName, props));
};

const constructPropAlternatives = (library: Library, klass: GirClass, namespaceName: string): string[][] =>
    constructPropEntries(library, klass, namespaceName, REQUIRED_CONSTRUCT_PROPS).filter(
        (entry) => typeof entry !== "string",
    );

export { constructPropAlternatives, requiredConstructPropNames, typedConstructPropNames };
