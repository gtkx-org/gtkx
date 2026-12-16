import type { Plugin } from "vite";
import { INJECTED_CSS_ID_RE, STYLESHEET_RUNTIME } from "./css.js";
import { moduleRequests, replaceRequests } from "./module-requests.js";
import { stripQuery } from "./strip-query.js";

const OWNER_SPECIFIER_PREFIX = "virtual:gtkx-global-styles/";
const OWNER_ID_PREFIX = "\0gtkx-global-styles:";
const OWNER_SPECIFIER_RE = new RegExp(`^${OWNER_SPECIFIER_PREFIX}`);
const OWNER_ID_RE = new RegExp(`^${OWNER_ID_PREFIX}`);

const ownedCssModule = (owner: string): string =>
    [
        `import { injectGlobalFor, injectLibraryGlobalFor } from "${STYLESHEET_RUNTIME}";`,
        `export const injectGlobal = injectGlobalFor(${JSON.stringify(owner)});`,
        `export const injectLibraryGlobal = injectLibraryGlobalFor(${JSON.stringify(owner)});`,
    ].join("\n");

function gtkxGlobalStyles(): Plugin {
    const owners: string[] = [];

    return {
        name: "gtkx:global-styles",
        enforce: "pre",
        apply: "serve",

        resolveId: {
            filter: { id: OWNER_SPECIFIER_RE },

            handler(source) {
                return OWNER_ID_PREFIX + source.slice(OWNER_SPECIFIER_PREFIX.length);
            },
        },

        load: {
            filter: { id: OWNER_ID_RE },

            handler(id) {
                const owner = owners[Number(id.slice(OWNER_ID_PREFIX.length))];

                return owner === undefined ? undefined : ownedCssModule(owner);
            },
        },

        transform: {
            filter: { id: INJECTED_CSS_ID_RE, code: STYLESHEET_RUNTIME },

            handler(code, id) {
                const requests = moduleRequests(code, id, STYLESHEET_RUNTIME);

                if (requests.length === 0) {
                    return;
                }

                const specifier = OWNER_SPECIFIER_PREFIX + String(owners.push(stripQuery(id)) - 1);

                return { code: replaceRequests(code, requests, specifier), map: null };
            },
        },
    };
}

export { gtkxGlobalStyles };
