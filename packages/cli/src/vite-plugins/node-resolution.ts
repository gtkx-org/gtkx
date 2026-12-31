import { MagicString } from "magic-string";
import { defaultServerConditions, type Plugin } from "vite";
import { editedCode } from "../internal/entry-imports.js";

const BUNDLER_CONDITION = "module";
const NODE_CONDITIONS = defaultServerConditions.filter((condition) => condition !== BUNDLER_CONDITION);
const NODE_MAIN_FIELDS = ["main"];
const UMD_FACTORY_CALL = "factory(require, exports)";
const UMD_FACTORY = "(function (require, exports";
const UMD_FACTORY_USING_MODULE_REQUIRE = "(function (__umdRequire, exports";

function gtkxNodeResolution(): Plugin {
    return {
        name: "gtkx:node-resolution",
        apply: "build",

        configEnvironment: (_name, { resolve }) => ({
            resolve: {
                ...(resolve?.conditions === undefined && { conditions: NODE_CONDITIONS }),
                ...(resolve?.mainFields === undefined && { mainFields: NODE_MAIN_FIELDS }),
            },
        }),

        transform: {
            filter: { code: UMD_FACTORY_CALL },
            handler: (code) => editedCode(new MagicString(code).replace(UMD_FACTORY, UMD_FACTORY_USING_MODULE_REQUIRE)),
        },
    };
}

export { gtkxNodeResolution };
