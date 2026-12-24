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

/**
 * Tells whether an edit that changes what a module imports needs a new process. One that adds or drops an import needs
 * it if the import reaches a file that the application bundles, whether or not other modules lie between; so does one
 * that drops an import made only for its effects, which nothing undoes. Any other import loads in place, and a module
 * that the application already runs brings in nothing new. In a stylesheet, each change to the imports needs it.
 */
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
