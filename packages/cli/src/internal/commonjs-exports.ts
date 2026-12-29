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
