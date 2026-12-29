import type { FutureOptions } from "@gtkx/config";
import type { ControlledProp, ElementPropsExport } from "@gtkx/config/elements";
import { resolveFuture, resolveGlitterGirPath } from "@gtkx/config/internal";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import ts from "typescript";
import type { ModuleExport } from "./react/element-config.js";
import type { OmittedProps } from "./store/jsx/omitted-props.js";
import { checkModules } from "./compile.js";
import { hashElementConfig, isGiStoreFresh } from "./fingerprint.js";
import { runGiCodegen } from "./gi.js";
import { Library, resolveBindingFlags } from "./gir/library.js";
import { generateGlModules, type GlGenerationReport } from "./khronos/pipeline.js";
import { acquireStoreLocks, sweepStagingDirs } from "./staging.js";
import { checkConsumers, resolvesStoreIn } from "./store/resolve-store.js";
import { registerSharedProjects, shareStore, type SharedProject, writeProjectLibraries } from "./store/shared-store.js";
import { hasExportedFiles } from "./store/store-exports.js";
import {
    discardPreparedStore,
    ensureStoreLink,
    type PreparedStore,
    hasStoreLayout,
    linkStoreDependencies,
    pinGiStore,
    publishStores,
    reclaimStoreArtifacts,
    type StoreOptions,
} from "./store/store-fs.js";
import { writeSharedStoreViews } from "./store/store-views.js";

type GlCodegenOptions = {
    registryPath: string;
    overridePath: string;
    checksPaths: string[];
    outputDir: string;
    resolveFrom: string;
};

/** What to generate and where to write it. */
type CodegenRunnerOptions = {
    /** GIR library identifiers such as `"Gtk-4.0"`. */
    libraries: string[];
    /** Directories to search for `.gir` files. */
    girPath: string[];
    /**
     * Where to write and link the `@gtkx/gi` store. With an `owner`, the store is shared with the other projects
     * that generated it and binds the union of their libraries. Each sharing project whose own `node_modules` does
     * not hold the store gets a view there that exports only the namespaces of its libraries.
     */
    gi: StoreOptions;
    /**
     * The project's configuration file. The project shares the store for as long as this file or a default one exists,
     * or when this is omitted for as long as its `package.json` does.
     */
    configFile?: string | undefined;
    /** Where to write and link the `@gtkx/jsx` store; omit to generate the gi store alone. */
    jsx?: StoreOptions | undefined;
    /** Component wrappers the project layers over the built-ins, keyed by GLib type name. */
    userComponents?: Record<string, ModuleExport>;
    /** GLib type names whose GObject their parent container creates, added to the framework's own. */
    userLazyElements?: string[];
    /** Base props interfaces the project's elements extend, keyed by GLib type name. */
    userProps?: Record<string, ElementPropsExport>;
    /** Props the project drops from the generated element props, keyed by GLib type name. */
    userOmittedProps?: OmittedProps;
    /**
     * Props that hold state the user edits, keyed by GLib type name, added to the framework's own and replacing those
     * it has for the same type and prop.
     */
    userControlledProps?: Record<string, Record<string, ControlledProp>>;
    /**
     * The project's `future` flags. Those that change the generated bindings apply: `v3SignalHandlerArguments`,
     * `v3InterfaceMethodPrecedence`, `v3NullArrayReturns`, `v3NullableGetters`, `v3WiderPropTypes`,
     * `v3NullableReturns`, `v3ExactNavigationTypes`, `v3TypedFormChoices`, `v3ExactOutputTypes`,
     * `v3OptionalSchemaPath`, `v3ExactItemIds`, `v3ExactPropTypes`, `v3AsyncVfuncs`,
     * `v3ExactHandlerTypes` and `v3ProvidedObjectErrors`.
     */
    future?: FutureOptions | undefined;
    /**
     * The project's `glitter` option. With Glitter, the GIR files of its installed release are searched before
     * `girPath`.
     *
     * Since 2.12.
     */
    glitter?: boolean | undefined;
    /** Regenerates both stores even when their fingerprints are fresh. */
    isForced?: boolean;
    /**
     * Drops the projects sharing the store whose requirements conflict with this one instead of failing; they
     * share it again when they next generate compatible bindings.
     */
    isSharingForced?: boolean;
    /** Maximum wait for each generated-store lock in milliseconds. Defaults to ten minutes. */
    lockTimeoutMs?: number | undefined;
    /**
     * Called before the gi store is regenerated, so callers can report a step that can take a while. Receives whether
     * files of either store are missing, rather than out of date.
     */
    onRegenerate?: ((isMissing: boolean) => void) | undefined;
};

/** What a `runCodegen` run produced. */
type CodegenRunnerResult = {
    /** Whether either store was rewritten; false means both were already fresh. */
    isRegenerated: boolean;
    /** How many namespaces the gi store was written with, zero when it was already fresh. */
    namespaces: number;
    /** How many JSX elements the jsx store binds, zero when no jsx store was requested. */
    intrinsicElements: number;
    /** Wall-clock duration of the run, in milliseconds. */
    duration: number;
};

type StoreResult = {
    isRegenerated: boolean;
    namespaces: number;
    intrinsicElements: number;
};

type GiStoreResult = { isRegenerated: boolean; namespaces: number; store: PreparedStore | undefined };

/**
 * Generates and links a project's GI and JSX stores from GObject Introspection libraries.
 * Use `resolveStore(projectRoot)` for store locations and versions; omit `jsx` when it is null.
 *
 * @remarks
 * GI regenerates when its inputs change or generated files are missing; JSX regenerates when GI or element
 * configuration changes. `isForced` bypasses freshness checks. Runs that write the same stores at the same time take
 * turns, and each checks what the one before it published. Existing stores are linked before generation,
 * restoring links removed during dependency installation even when regeneration is unnecessary.
 *
 * @param options Libraries, GIR paths, store locations, and generation settings.
 * @returns Regenerated outputs and elapsed time.
 * @throws If there is no GIR directory to search, a `userControlledProps` entry matches no property of its type that can
 * be written after construction, or a package of the store's owner that imports the bindings cannot import the store
 * from its real path, as when it is installed above the store or linked from another directory.
 */
const runCodegen = async (options: CodegenRunnerOptions): Promise<CodegenRunnerResult> => {
    const start = Date.now();
    const { owner, storeDir } = options.gi;

    if (owner !== undefined) {
        checkConsumers(owner, dirname(dirname(storeDir)));
    }

    const stores = [storeDir];

    if (options.jsx !== undefined) {
        stores.push(options.jsx.storeDir);
    }

    const release = await acquireStoreLocks(stores, options.lockTimeoutMs);

    try {
        const store = await emitStores({ ...options, future: resolveFuture(options) });

        return {
            isRegenerated: store.isRegenerated,
            namespaces: store.namespaces,
            intrinsicElements: store.intrinsicElements,
            duration: Date.now() - start,
        };
    } finally {
        release();
    }
};

const moduleExportNames = (path: string): Set<string> => {
    const program = ts.createProgram([path], {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
    });

    const source = program.getSourceFile(path);

    if (source === undefined) {
        throw new Error(`TypeScript did not load ${path}`);
    }

    const checker = program.getTypeChecker();
    const symbol = checker.getSymbolAtLocation(source);

    if (symbol === undefined) {
        throw new Error(`TypeScript did not create a module symbol for ${path}`);
    }

    return new Set(checker.getExportsOfModule(symbol).map((entry) => entry.getName()));
};

const runGlCodegen = (options: GlCodegenOptions): GlGenerationReport => {
    const { files, report } = generateGlModules({
        registryPath: options.registryPath,
        overrideExports: moduleExportNames(options.overridePath),
    });

    const sourceDir = dirname(options.overridePath);
    const outputName = relative(sourceDir, options.outputDir);

    checkModules({
        modules: [
            ...[...files].map(([fileName, source]) => ({ fileName: join(outputName, fileName), source })),
            ...options.checksPaths.map((path) => ({ fileName: basename(path), source: readFileSync(path, "utf8") })),
        ],
        resolveFrom: options.resolveFrom,
        label: "the generated gl modules",
    });

    mkdirSync(options.outputDir, { recursive: true });

    for (const [fileName, source] of files) {
        writeFileSync(join(options.outputDir, fileName), source);
    }

    return report;
};

const jsxUserOptions = (options: CodegenRunnerOptions) => ({
    userComponents: options.userComponents ?? {},
    userLazyElements: options.userLazyElements ?? [],
    userProps: options.userProps ?? {},
    userOmittedProps: options.userOmittedProps ?? {},
    userControlledProps: options.userControlledProps ?? {},
});

const emitGiStore = (options: CodegenRunnerOptions, isMissing: boolean, loadLibrary: () => Library): GiStoreResult => {
    const { gi, libraries, girPath } = options;

    const giInputs = {
        girFiles: [],
        typelibFiles: [],
        libraries,
        girPath,
        storeVersion: gi.version,
        future: resolveBindingFlags(options.future),
    };

    const isRegenerated = options.isForced === true || !isGiStoreFresh(gi.storeDir, giInputs);

    if (!isRegenerated) {
        return { isRegenerated, namespaces: 0, store: undefined };
    }

    options.onRegenerate?.(isMissing);
    const result = runGiCodegen(loadLibrary(), { gi, libraries, girPath });

    return { isRegenerated, namespaces: result.namespaces, store: result.store };
};

const sharedProject = (options: CodegenRunnerOptions): SharedProject => ({
    configFile: options.configFile,
    libraries: options.libraries,
    girPath: options.girPath,
    future: resolveBindingFlags(options.future),
    jsx:
        options.jsx === undefined
            ? null
            : hashElementConfig({
                  components: options.userComponents ?? {},
                  lazyElements: options.userLazyElements ?? [],
                  props: options.userProps ?? {},
                  omittedProps: options.userOmittedProps ?? {},
                  controlledProps: options.userControlledProps ?? {},
              }),
});

const emitStores = async (input: CodegenRunnerOptions): Promise<StoreResult> => {
    const { gi, jsx } = input;
    const { owner } = gi;
    const project = sharedProject(input);
    const resolvesStore = (root: string): boolean => resolvesStoreIn(root, dirname(dirname(gi.storeDir)));

    const shared =
        owner === undefined
            ? null
            : shareStore(gi.storeDir, owner, resolvesStore, project, input.isSharingForced === true);

    const libraries = shared?.libraries ?? input.libraries;
    const glitterGirPath = await resolveGlitterGirPath(input, owner ?? process.cwd(), libraries, input.girPath);
    const girPath = [...glitterGirPath, ...input.girPath];

    if (girPath.length === 0) {
        throw new Error("codegen needs at least one GIR search path; pass the result of resolveGirPath");
    }

    const isMissing = [gi, jsx].some((store) => store !== undefined && !hasExportedFiles(store.storeDir));
    const isForced = input.isForced === true || isMissing || !hasStoreLayout(gi, jsx);
    const options = { ...input, libraries, girPath, isForced };
    reclaimStoreArtifacts(gi);

    for (const store of [gi, jsx]) {
        if (store !== undefined) {
            sweepStagingDirs(store.storeDir);
            linkStoreDependencies(store);
            ensureStoreLink(store);
        }
    }

    if (jsx !== undefined) {
        pinGiStore(jsx.storeDir);
    }

    let library: Library | undefined;
    const loadLibrary = (): Library => (library ??= Library.load(libraries, girPath, options.future));
    const giResult = emitGiStore(options, isMissing, loadLibrary);
    let jsxStore: PreparedStore | undefined;
    let intrinsicElements = 0;

    try {
        if (jsx !== undefined) {
            const { runJsxCodegen } = await import("./jsx.js");

            const result = await runJsxCodegen({
                getLibrary: loadLibrary,
                jsx,
                ...jsxUserOptions(options),
                isGiRegenerated: giResult.isRegenerated,
                isForced,
            });

            jsxStore = result.store;
            intrinsicElements = result.intrinsicElementCount;
        }

        if (shared !== null) {
            writeProjectLibraries(giResult.store?.dir ?? gi.storeDir, shared.projects);
        }

        if (giResult.store !== undefined || jsxStore !== undefined) {
            publishStores({ gi: giResult.store, giLink: gi, jsx: jsxStore, jsxLink: jsx });
        }

        if (shared !== null) {
            registerSharedProjects(gi.storeDir, shared.projects);
            writeSharedStoreViews(gi, jsx ?? null, shared.projects);
        }

        return {
            isRegenerated: giResult.isRegenerated || jsxStore !== undefined,
            namespaces: giResult.namespaces,
            intrinsicElements,
        };
    } catch (error) {
        discardPreparedStore(giResult.store);
        discardPreparedStore(jsxStore);
        throw error;
    }
};

export { runCodegen, runGlCodegen, type CodegenRunnerOptions, type CodegenRunnerResult };
