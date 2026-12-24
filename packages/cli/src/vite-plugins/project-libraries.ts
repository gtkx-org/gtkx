import type { Plugin, UserConfig } from "vite";
import { PROJECT_LIBRARIES_FILENAME } from "@gtkx/codegen/internal";
import { viteProjectRoot } from "@gtkx/config/internal";
import { readProjectLibraries } from "@gtkx/utils";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Gives shared bindings the libraries of the project that Vite runs for, whose directory a process need not run in. */
function gtkxProjectLibraries(): Plugin {
    const state = { root: "" };

    return {
        name: "gtkx:project-libraries",

        config(config: UserConfig) {
            state.root = realpathSync(viteProjectRoot(config));
        },

        transform: {
            filter: { id: /[/\\]gi[/\\]shared-libraries\.js$/, code: "readProjectLibraries" },

            handler(_code, id) {
                const record = new URL(PROJECT_LIBRARIES_FILENAME, pathToFileURL(id));
                const libraries = readProjectLibraries(record, state.root);

                return { code: `export const sharedLibraries = ${JSON.stringify(libraries)};`, map: null };
            },
        },
    };
}

export { gtkxProjectLibraries };
