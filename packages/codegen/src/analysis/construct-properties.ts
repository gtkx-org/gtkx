import { REQUIRED_CONSTRUCT_PROPS } from "@gtkx/config/elements";
import type { GirClass } from "../gir/class.js";
import type { Library } from "../gir/library.js";
import { ancestorChain } from "../gir/ancestry.js";
import { getGlibName } from "../store/jsx/intrinsic-elements.js";

const requiredConstructPropEntries = (
    library: Library,
    klass: GirClass,
    namespaceName: string,
): (string | string[])[] =>
    [...ancestorChain(library, klass, namespaceName)].flatMap(
        ({ klass: ancestor }) => REQUIRED_CONSTRUCT_PROPS[getGlibName(ancestor) ?? ""] ?? [],
    );

const requiredConstructPropNames = (library: Library, klass: GirClass, namespaceName: string): Set<string> =>
    new Set(requiredConstructPropEntries(library, klass, namespaceName).filter((entry) => typeof entry === "string"));

/** The sets of alternatives `klass` must be constructed with one of, each a list of camelCased property names. */
const constructPropAlternatives = (library: Library, klass: GirClass, namespaceName: string): string[][] =>
    requiredConstructPropEntries(library, klass, namespaceName).filter((entry) => typeof entry !== "string");

export { constructPropAlternatives, requiredConstructPropNames };
