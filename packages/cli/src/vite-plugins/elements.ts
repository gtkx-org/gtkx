import type { ConfigLoader } from "@gtkx/config";
import type { Plugin, Rollup } from "vite";
import { GTKX_ELEMENTS_VIRTUAL_ID } from "@gtkx/config/internal";
import { isGtkxPackage } from "@gtkx/utils";
import { MagicString } from "magic-string";
import { resolve } from "node:path";
import { parseSync, Visitor } from "vite";
import { editedCode, importStatement, prependStatement } from "../internal/entry-imports.js";
import { readFileOrNull } from "../internal/read-file.js";
import { parseRuntimeImportsIn, sourceLanguage } from "../internal/source-imports.js";
import { packageForModule } from "./build-manifest.js";
import { stripQuery } from "./strip-query.js";

type ElementsState = {
    entryPath: string;
    modules: string[];
    loadsWithEntry: Promise<boolean> | null;
};

const REACT_PACKAGE = "@gtkx/react";
const CREATE_ROOT = "createRoot";

const usesCreateRoot = (code: string, path: string): boolean => {
    const lang = sourceLanguage(path);

    if (lang === undefined || !code.includes(CREATE_ROOT)) {
        return false;
    }

    const names: Set<string> = new Set();

    new Visitor({
        Identifier: ({ name }) => {
            names.add(name);
        },
    }).visit(parseSync(path, code, { lang }).program);

    return names.has(CREATE_ROOT);
};

const reachesCreateRoot = async (
    context: Pick<Rollup.PluginContext, "resolve">,
    sources: Iterable<string>,
    importer: string,
    reached: Set<string> = new Set(),
): Promise<boolean> => {
    for (const source of sources) {
        const id = isGtkxPackage(source) ? undefined : (await context.resolve(source, importer))?.id;

        if (id === undefined || reached.has(id)) {
            continue;
        }

        reached.add(id);
        const path = stripQuery(id);

        if (
            usesCreateRoot(readFileOrNull(path) ?? "", path) ||
            (await reachesCreateRoot(context, parseRuntimeImportsIn(path)?.sources ?? [], id, reached))
        ) {
            return true;
        }
    }

    return false;
};

const importsElements = async (
    context: Pick<Rollup.PluginContext, "resolve">,
    state: ElementsState,
    code: string,
    path: string,
): Promise<boolean> => {
    if (state.modules.length === 0) {
        return false;
    }

    state.loadsWithEntry ??= reachesCreateRoot(context, state.modules, state.entryPath);

    return (await state.loadsWithEntry)
        ? resolve(path) === state.entryPath
        : usesCreateRoot(code, path) && packageForModule(path)?.manifest.name !== REACT_PACKAGE;
};

function gtkxElements(loadConfig: ConfigLoader, entryPath: string): Plugin {
    const state: ElementsState = { entryPath, modules: [], loadsWithEntry: null };

    return {
        name: "gtkx:elements",
        enforce: "pre",

        async configResolved({ root }) {
            const { elements, elementComponents } = await loadConfig.resolve(root);
            state.entryPath = resolve(root, entryPath);

            state.modules = [
                ...(elements === null ? [] : [elements]),
                ...Object.values(elementComponents).map(({ module }) => module),
            ];
        },

        async transform(code, id) {
            return (await importsElements(this, state, code, stripQuery(id)))
                ? editedCode(prependStatement(new MagicString(code), importStatement(GTKX_ELEMENTS_VIRTUAL_ID)))
                : undefined;
        },
    };
}

export { gtkxElements };
