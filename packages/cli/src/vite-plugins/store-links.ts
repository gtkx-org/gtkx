import type { Plugin, UserConfig } from "vite";
import { ensureStoreLinks } from "@gtkx/codegen/internal";
import { viteProjectRoot } from "@gtkx/config/internal";

const GENERATED_MODULE_IMPORT = /["']@gtkx\/(?:gi|jsx)["'/]/;

function gtkxStoreLinks(): Plugin {
    const state = { root: "" };

    return {
        name: "gtkx:store-links",
        enforce: "post",

        config(config: UserConfig) {
            state.root = viteProjectRoot(config);
        },

        transform: {
            filter: { code: GENERATED_MODULE_IMPORT },

            handler() {
                ensureStoreLinks(state.root);
            },
        },
    };
}

export { gtkxStoreLinks };
