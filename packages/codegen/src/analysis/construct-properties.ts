import { REQUIRED_CONSTRUCT_PROPS } from "@gtkx/config/elements";
import type { GirClass } from "../gir/class.js";
import type { Library } from "../gir/library.js";
import { ancestorChain } from "../gir/ancestry.js";
import { getGlibName } from "../store/jsx/intrinsic-elements.js";

const requiredConstructPropNames = (library: Library, klass: GirClass, namespaceName: string): Set<string> =>
    new Set(
        ancestorChain(library, klass, namespaceName).flatMap(({ klass: ancestor }) =>
            (REQUIRED_CONSTRUCT_PROPS[getGlibName(ancestor) ?? ""] ?? []).filter((entry) => typeof entry === "string"),
        ),
    );

export { requiredConstructPropNames };
