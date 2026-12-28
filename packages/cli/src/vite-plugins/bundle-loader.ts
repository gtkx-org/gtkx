import type { Plugin } from "vite";
import { BUNDLE_FILENAME } from "./esm-extension.js";

const LOADER_ID = "\0gtkx-bundle-loader";

const loaderModule = (entryPath: string, shouldApplySourceMaps: boolean): string =>
    [
        'import * as nodeModule from "node:module";',
        "nodeModule.enableCompileCache?.();",
        ...(shouldApplySourceMaps ? ["nodeModule.setSourceMapsSupport?.(true, { nodeModules: true });"] : []),
        `await import(${JSON.stringify(entryPath)});`,
    ].join("\n");

function gtkxBundleLoader(entryPath: string, shouldApplySourceMaps: boolean): Plugin {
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
            return id === LOADER_ID ? loaderModule(entryPath, shouldApplySourceMaps) : null;
        },
    };
}

export { gtkxBundleLoader };
