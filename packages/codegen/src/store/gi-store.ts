import { sortStrings } from "@gtkx/utils";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { SourceModule } from "../compile.js";
import { FINGERPRINT_FILENAME, type GiFingerprint } from "../fingerprint.js";
import { renderStoreBootstrapModule } from "./gi/bootstrap.js";
import { type GeneratedLibraries, LIBRARIES_FILENAME, renderGeneratedLibraries } from "./gi/generated-libraries.js";
import { NAMESPACES_FILENAME, type NamespaceIncludes, renderNamespaceIncludes } from "./gi/namespace-includes.js";
import { namespaceOverrides, renderOverrideExports } from "./gi/overrides.js";
import {
    buildManifest,
    namespaceBarrel,
    type PreparedStore,
    prepareStore,
    type StoreOptions,
    subpathExport,
} from "./store-fs.js";

type GiNamespaceInput = {
    directory: string;
    rawSource: string;
    rawBootstrapSource: string;
    girFile: string;
};

type GiStoreRecords = {
    fingerprint: GiFingerprint;
    libraries: GeneratedLibraries;
    includes: NamespaceIncludes;
};

const OVERRIDES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "overrides");
const STORE_SIDE_EFFECTS = ["**/bootstrap.js", "**/overrides/*.js", "**/index.js"];

/** Path of the TypeScript source of one of a namespace's override modules, such as `glib/overrides/variant.ts`. */
const overrideModulePath = (directory: string, module: string): string =>
    join(OVERRIDES_ROOT, directory, "overrides", `${module}.ts`);

const overrideFiles = (directory: string): SourceModule[] =>
    namespaceOverrides(directory).map(({ module }) =>
        overrideModule(`${directory}/overrides/${module}.ts`, overrideModulePath(directory, module)),
    );

const overrideModule = (fileName: string, overridePath: string): SourceModule => ({
    fileName,
    source: readFileSync(overridePath, "utf8"),
    origin: overridePath,
});

const overrideIndexPath = (directory: string): string => join(OVERRIDES_ROOT, directory, "index.ts");

/** Source of a namespace's `@gtkx/gi` module: its override index, or a plain barrel, and the override re-exports. */
const barrelSource = (directory: string): string => {
    const overrideIndex = overrideIndexPath(directory);
    const index = existsSync(overrideIndex) ? readFileSync(overrideIndex, "utf8") : namespaceBarrel(directory).source;

    return `import "./bootstrap.js";\n${index}${renderOverrideExports(directory).join("\n")}\n`;
};

const barrelFile = (directory: string, girFile: string): SourceModule => {
    const overrideIndex = overrideIndexPath(directory);

    return {
        fileName: namespaceBarrel(directory).fileName,
        source: barrelSource(directory),
        origin: existsSync(overrideIndex) ? overrideIndex : girFile,
    };
};

const collectStoreSources = (
    namespaces: GiNamespaceInput[],
): { collected: SourceModule[]; exportsMap: Record<string, unknown> } => {
    const exportsMap: Record<string, unknown> = {};
    const collected: SourceModule[] = [];

    for (const { directory, rawSource, rawBootstrapSource, girFile } of namespaces) {
        collected.push(
            { fileName: `${directory}/${directory}.ts`, source: rawSource, origin: girFile },
            ...overrideFiles(directory),
            barrelFile(directory, girFile),
            { fileName: `${directory}/bootstrap.ts`, source: rawBootstrapSource, origin: girFile },
        );

        exportsMap[`./${directory}`] = subpathExport(`${directory}/index`);
    }

    return { collected, exportsMap };
};

const storePeerDependencies = (externalPackages: string[]): Record<string, string> =>
    Object.fromEntries(sortStrings(["@gtkx/runtime", ...externalPackages]).map((name) => [name, "*"]));

const writeGiStore = (
    options: StoreOptions,
    namespaces: GiNamespaceInput[],
    externalPackages: string[],
    records: GiStoreRecords,
    listedSharedLibraries: string[],
): PreparedStore => {
    const { collected, exportsMap } = collectStoreSources(namespaces);

    return prepareStore({
        storeDir: options.storeDir,
        linkDir: options.linkDir,
        shouldKeepSources: options.shouldKeepSources,
        files: [
            ...collected,
            {
                fileName: "bootstrap.ts",
                source: renderStoreBootstrapModule(
                    namespaces.map(({ directory }) => directory),
                    listedSharedLibraries,
                ),
            },
        ],
        manifest: buildManifest({
            name: "@gtkx/gi",
            version: options.version,
            exports: exportsMap,
            sideEffects: STORE_SIDE_EFFECTS,
            peerDependencies: storePeerDependencies(externalPackages),
        }),
        rawFiles: [
            { relativePath: FINGERPRINT_FILENAME, content: `${JSON.stringify(records.fingerprint, null, 2)}\n` },
            { relativePath: LIBRARIES_FILENAME, content: renderGeneratedLibraries(records.libraries) },
            { relativePath: NAMESPACES_FILENAME, content: renderNamespaceIncludes(records.includes) },
        ],
    });
};

export {
    barrelSource,
    collectStoreSources,
    overrideIndexPath,
    overrideModulePath,
    writeGiStore,
    type GiNamespaceInput,
};
