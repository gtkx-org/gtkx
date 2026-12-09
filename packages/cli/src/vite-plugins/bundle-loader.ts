import type { Plugin } from "vite";
import { BUNDLE_FILENAME } from "./esm-extension.js";

const LOADER_ID = "\0gtkx-bundle-loader";

// Node compiles every module of a static import graph before it runs the first, so the compile cache must be enabled
// before the app is imported. Deno's node:module has no enableCompileCache.
const loaderModule = (entryPath: string): string =>
    [
        'import * as nodeModule from "node:module";',
        "nodeModule.enableCompileCache?.();",
        `await import(${JSON.stringify(entryPath)});`,
    ].join("\n");

function gtkxBundleLoader(entryPath: string): Plugin {
    return {
        name: "gtkx:bundle-loader",
        apply: "build",

        buildStart() {
            this.emitFile({ type: "chunk", id: LOADER_ID, fileName: BUNDLE_FILENAME });
        },

        resolveId(source) {
            return source === LOADER_ID ? LOADER_ID : null;
        },

        load(id) {
            return id === LOADER_ID ? loaderModule(entryPath) : null;
        },
    };
}

export { gtkxBundleLoader };
