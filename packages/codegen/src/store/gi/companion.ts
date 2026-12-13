import { sanitizeTypeIdentifier } from "@gtkx/utils";
import type { GirClass } from "../../gir/class.js";
import type { ModuleContext } from "../../writer/context.js";
import { getParentRef } from "../../gir/ancestry.js";

const parentCompanionRef = (context: ModuleContext, klass: GirClass, suffix: string): string | undefined => {
    const parent = getParentRef(klass);

    if (parent === undefined) {
        return undefined;
    }

    return context.qualify(
        parent.namespaceName ?? context.namespace.name,
        `${sanitizeTypeIdentifier(parent.typeName)}${suffix}`,
    );
};

export { parentCompanionRef };
