import { isRecord } from "@gtkx/utils";
import type { ModuleExports } from "./module-loads.js";

const COMMONJS_EXPORTS = "module.exports";

const getAccessors = (source: object): PropertyDescriptorMap =>
    Object.fromEntries(
        Object.entries(Object.getOwnPropertyDescriptors(source)).map(([name, { enumerable = false }]) => [
            name,
            { enumerable, get: (): unknown => Reflect.get(source, name) },
        ]),
    );

/**
 * Adds to the namespace Node gives a CommonJS module the properties of `module.exports` that Node does not find in its
 * source, which the build reads too. A thenable keeps Node's namespace, since loading the module would await it.
 */
const withCommonJsExports = (namespace: ModuleExports): ModuleExports => {
    const exports = namespace[COMMONJS_EXPORTS];

    if (!(isRecord(exports) || typeof exports === "function") || "then" in exports) {
        return namespace;
    }

    return Object.defineProperties(
        { __proto__: Reflect.getPrototypeOf(exports) },
        { ...getAccessors(exports), ...getAccessors(namespace) },
    );
};

export { COMMONJS_EXPORTS, withCommonJsExports };
