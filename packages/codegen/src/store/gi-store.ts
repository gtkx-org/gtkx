import { sortStrings } from "@gtkx/utils";
import { existsSync, readFileSync } from "node:fs";
import type { SourceModule } from "../compile.js";
import { FINGERPRINT_FILENAME, type GiFingerprint } from "../fingerprint.js";
import {
    renderFutureModule,
    renderSharedLibrariesModule,
    renderStoreBootstrapModule,
    type StoreBootstrap,
} from "./gi/bootstrap.js";
import { type GeneratedLibraries, LIBRARIES_FILENAME, renderGeneratedLibraries } from "./gi/generated-libraries.js";
import { NAMESPACES_FILENAME, type NamespaceIncludes, renderNamespaceIncludes } from "./gi/namespace-includes.js";
import { namespaceOverrides, overrideIndexPath, overrideModulePath, renderOverrideExports } from "./gi/overrides.js";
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
    rawDeclarationSource: string;
    rawBootstrapSource: string;
    rawRegistrationSource: string;
    girFile: string;
};

type SplitNamespaces = {
    namespaces: GiNamespaceInput[];
    externalPackages: string[];
};

type GiStoreRecords = {
    fingerprint: GiFingerprint;
    libraries: GeneratedLibraries;
    includes: NamespaceIncludes;
};

const STORE_SIDE_EFFECTS = ["**/bootstrap.js", "**/overrides/*.js", "**/index.js"];

const overrideFiles = (directory: string): SourceModule[] =>
    namespaceOverrides(directory).map(({ module }) =>
        overrideModule(`${directory}/overrides/${module}.ts`, overrideModulePath(directory, module)),
    );

const overrideModule = (fileName: string, overridePath: string): SourceModule => ({
    fileName,
    source: readFileSync(overridePath, "utf8"),
    origin: overridePath,
});

const barrelSource = (directory: string): string => {
    const overrideIndex = overrideIndexPath(directory);
    const index = existsSync(overrideIndex) ? readFileSync(overrideIndex, "utf8") : namespaceBarrel(directory).source;

    return `import "./bootstrap.js";\n${index}${renderOverrideExports(directory).join("\n")}\n`;
};

const barrelFile = ({ directory, rawRegistrationSource, girFile }: GiNamespaceInput): SourceModule => {
    const overrideIndex = overrideIndexPath(directory);

    return {
        fileName: namespaceBarrel(directory).fileName,
        source: barrelSource(directory) + rawRegistrationSource,
        origin: existsSync(overrideIndex) ? overrideIndex : girFile,
    };
};

const collectStoreSources = (
    namespaces: GiNamespaceInput[],
): { collected: SourceModule[]; exportsMap: Record<string, unknown> } => {
    const exportsMap: Record<string, unknown> = {};
    const collected: SourceModule[] = [];

    for (const namespace of namespaces) {
        const { directory, rawSource, rawDeclarationSource, rawBootstrapSource, girFile } = namespace;

        collected.push(
            {
                fileName: `${directory}/${directory}.ts`,
                source: rawSource,
                declarationSource: rawDeclarationSource,
                origin: girFile,
            },
            ...overrideFiles(directory),
            barrelFile(namespace),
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
    { namespaces, externalPackages }: SplitNamespaces,
    records: GiStoreRecords,
    { sharedLibraries, runtimeFuture, future }: StoreBootstrap,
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
                    future,
                ),
            },
            { fileName: "future.ts", source: renderFutureModule(runtimeFuture) },
            { fileName: "shared-libraries.ts", source: renderSharedLibrariesModule(sharedLibraries) },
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

export { barrelSource, collectStoreSources, writeGiStore, type GiNamespaceInput, type SplitNamespaces };
