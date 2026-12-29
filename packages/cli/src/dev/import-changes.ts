import type { DevEnvironment, EnvironmentModuleNode } from "vite";
import { reachedModules } from "../internal/reached-modules.js";
import {
    parseRuntimeImportsIn,
    type RuntimeImports,
    type SourceImport,
    sourceLanguage,
} from "../internal/source-imports.js";
import { SCHEMA_SUFFIX } from "../settings/schema.js";
import { isAssetSpecifier, isUrlSpecifier, parseResourceSpecifier } from "../vite-plugins/asset-specifier.js";
import { readStylesheetImports, STYLESHEET_RE } from "../vite-plugins/css.js";

type ImportChange = {
    path: string;
    previous: RuntimeImports;
    current: RuntimeImports;
};

const readRuntimeImports = (path: string): RuntimeImports | null => {
    if (sourceLanguage(path) !== undefined) {
        return parseRuntimeImportsIn(path);
    }

    const sources = readStylesheetImports(path);

    return sources && { sources: new Set(sources), effects: new Set(sources) };
};

const isBundledFile = (id: string): boolean =>
    isAssetSpecifier(id) ||
    isUrlSpecifier(id) ||
    parseResourceSpecifier(id) !== null ||
    STYLESHEET_RE.test(id) ||
    id.endsWith(SCHEMA_SUFFIX);

const needsRestartForImports = async (
    environment: DevEnvironment,
    imports: SourceImport[],
    { path, previous, current }: ImportChange,
): Promise<boolean> => {
    const added = current.sources.difference(previous.sources);
    const dropped = previous.sources.difference(current.sources);

    if (added.size + dropped.size === 0) {
        return false;
    }

    if (sourceLanguage(path) === undefined || !dropped.isDisjointFrom(previous.effects)) {
        return true;
    }

    const reachesBundledFile = async (
        sources: ReadonlySet<string>,
        isInUse: (module: EnvironmentModuleNode) => boolean,
    ): Promise<boolean> => {
        const requests = [...sources].map((source) => ({ source, importer: path }));

        const reached = await reachedModules(environment, requests, imports, (id) => {
            const module = environment.moduleGraph.getModuleById(id);

            return module !== undefined && isInUse(module);
        });

        return reached.values().some(isBundledFile);
    };

    return (
        (await reachesBundledFile(added, (module) => module.ssrModule !== null)) ||
        reachesBundledFile(dropped, (module) => module.importers.size > 1)
    );
};

export { needsRestartForImports, readRuntimeImports };
