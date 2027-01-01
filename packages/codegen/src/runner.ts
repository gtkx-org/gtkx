import type { FutureOptions } from "@gtkx/config";
import type { ControlledProp, ElementPropsExport } from "@gtkx/config/elements";
import { resolveFuture, resolveGlitterGirPath } from "@gtkx/config/internal";
import { createRuntimeFuture, type RuntimeFuture } from "@gtkx/utils";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import ts from "typescript";
import type { OmittedProps } from "./store/jsx/omitted-props.js";
import { checkModules } from "./compile.js";
import { findFreshGiFiles, type GiFiles, hashElementConfig } from "./fingerprint.js";
import { runGiCodegen } from "./gi.js";
import { Library, resolveBindingFlags } from "./gir/library.js";
import { generateGlModules, type GlGenerationReport } from "./khronos/pipeline.js";
import { type ModuleExport, relativeModules } from "./react/element-config.js";
import { acquireStoreLocks, sweepStagingDirs } from "./staging.js";
import { checkConsumers, resolvesStoreIn } from "./store/resolve-store.js";
import {
    leaveOutUninstalled,
    registerSharedProjects,
    shareStore,
    type SharedProject,
    type SharedStore,
    writeProjectRecords,
} from "./store/shared-store.js";
import { hasExportedFiles } from "./store/store-exports.js";
import {
    discardPreparedStore,
    ensureStoreLink,
    type PreparedStore,
    hasStoreLayout,
    linkStoreDependencies,
    pinGiStore,
    publishedStoreDir,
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
     * `v3ExactHandlerTypes`, `v3ProvidedObjectErrors`, `v3RequiredVfuncs`, `v3CancelledSearchErrors`,
     * `v3AsyncSerializers`, `v3RequiredConstructProps` and `v3PublicEnumNames`. The bindings also turn on
     * `v3CollectWrappers`, `v3ClosedReplyDescriptors`, `v3InvalidTextErrors` and `v3LocalSymbols` in a program that
     * loads them.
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

type ProjectBindings = Pick<
    CodegenRunnerOptions,
    | "libraries"
    | "girPath"
    | "configFile"
    | "userComponents"
    | "userLazyElements"
    | "userProps"
    | "userOmittedProps"
    | "userControlledProps"
    | "future"
    | "glitter"
>;

type WorkspaceProject = ProjectBindings & { root: string; hasJsx: boolean };
type WorkspaceCodegenOptions = CodegenRunnerOptions & { workspaceProjects: WorkspaceProject[] };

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

type GiStoreResult = GiFiles & { isRegenerated: boolean; namespaces: number; store: PreparedStore | undefined };
type JsxStoreResult = { intrinsicElementCount: number; store?: PreparedStore };
type PreparedStores = { gi: PreparedStore | undefined; jsx: PreparedStore | undefined };

const runWorkspaceCodegen = async (options: WorkspaceCodegenOptions): Promise<CodegenRunnerResult> => {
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
const runCodegen = (options: CodegenRunnerOptions): Promise<CodegenRunnerResult> =>
    runWorkspaceCodegen({ ...options, workspaceProjects: [] });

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

const jsxUserOptions = (options: ProjectBindings, gi: StoreOptions) => {
    const namespaceDir = join(publishedStoreDir(gi, "jsx"), "namespace");

    return {
        userComponents: relativeModules(options.userComponents ?? {}, namespaceDir),
        userLazyElements: options.userLazyElements ?? [],
        userProps: relativeModules(options.userProps ?? {}, namespaceDir),
        userOmittedProps: options.userOmittedProps ?? {},
        userControlledProps: options.userControlledProps ?? {},
    };
};

const emitJsxStore = async (
    options: CodegenRunnerOptions,
    loadLibrary: () => Library,
    isGiRegenerated: boolean,
): Promise<JsxStoreResult> => {
    if (options.jsx === undefined) {
        return { intrinsicElementCount: 0 };
    }

    const { runJsxCodegen } = await import("./jsx.js");

    return runJsxCodegen({
        getLibrary: loadLibrary,
        jsx: options.jsx,
        ...jsxUserOptions(options, options.gi),
        isGiRegenerated,
        isForced: options.isForced === true,
    });
};

const resolveRuntimeFuture = (future: FutureOptions | undefined): RuntimeFuture =>
    createRuntimeFuture((flag) => future?.[flag] === true);

const emitGiStore = (options: CodegenRunnerOptions, isMissing: boolean, loadLibrary: () => Library): GiStoreResult => {
    const { gi, libraries, girPath } = options;
    const runtimeFuture = gi.owner === undefined ? resolveRuntimeFuture(options.future) : null;

    const giInputs = {
        girFiles: [],
        typelibFiles: [],
        libraries,
        girPath,
        storeVersion: gi.version,
        future: resolveBindingFlags(options.future),
        runtimeFuture,
    };

    const fresh = options.isForced === true ? undefined : findFreshGiFiles(gi.storeDir, giInputs);

    if (fresh !== undefined) {
        return { ...fresh, isRegenerated: false, namespaces: 0, store: undefined };
    }

    options.onRegenerate?.(isMissing);
    const library = loadLibrary();
    const { namespaces, store } = runGiCodegen(library, { gi, libraries, girPath, runtimeFuture });

    return { girFiles: library.girFiles, typelibFiles: library.typelibFiles, isRegenerated: true, namespaces, store };
};

const sharedProject = (options: ProjectBindings, gi: StoreOptions, hasJsx: boolean): SharedProject => {
    const future = resolveFuture(options);

    const { userComponents, userLazyElements, userProps, userOmittedProps, userControlledProps } = jsxUserOptions(
        options,
        gi,
    );

    return {
        configFile: options.configFile,
        libraries: options.libraries,
        girPath: options.girPath,
        future: resolveBindingFlags(future),
        runtimeFuture: resolveRuntimeFuture(future),
        jsx: hasJsx
            ? hashElementConfig({
                  components: userComponents,
                  lazyElements: userLazyElements,
                  props: userProps,
                  omittedProps: userOmittedProps,
                  controlledProps: userControlledProps,
              })
            : null,
        hasGenerated: true,
    };
};

const shareGiStore = (options: WorkspaceCodegenOptions): SharedStore | null => {
    const { gi } = options;
    const { owner, storeDir } = gi;

    if (owner === undefined) {
        return null;
    }

    return shareStore(storeDir, [owner, sharedProject(options, gi, options.jsx !== undefined)], {
        resolvesStore: (root) => resolvesStoreIn(root, dirname(dirname(storeDir))),
        configured: options.workspaceProjects.map((project) => [
            project.root,
            sharedProject(project, gi, project.hasJsx),
        ]),
        isForced: options.isSharingForced === true,
    });
};

const resolveSearchPath = async (options: CodegenRunnerOptions, libraries: string[]): Promise<string[]> => {
    const projectRoot = options.gi.owner ?? process.cwd();
    const glitterGirPath = await resolveGlitterGirPath(options, projectRoot, libraries, options.girPath);
    const girPath = [...glitterGirPath, ...options.girPath];

    if (girPath.length === 0) {
        throw new Error("codegen needs at least one GIR search path; pass the result of resolveGirPath");
    }

    return girPath;
};

const repairStores = (gi: StoreOptions, jsx: StoreOptions | undefined): void => {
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
};

const publishPreparedStores = (
    { gi, jsx }: CodegenRunnerOptions,
    prepared: PreparedStores,
    shared: SharedStore | null,
): void => {
    if (shared !== null && prepared.gi !== undefined) {
        writeProjectRecords(prepared.gi.dir, gi, shared.projects);
    }

    if (prepared.gi !== undefined || prepared.jsx !== undefined) {
        publishStores({ gi: prepared.gi, giLink: gi, jsx: prepared.jsx, jsxLink: jsx });
    }

    if (shared !== null) {
        writeProjectRecords(gi.storeDir, gi, shared.projects);
        writeSharedStoreViews(gi, jsx ?? null, shared.projects);
    }
};

const emitStores = async (input: WorkspaceCodegenOptions): Promise<StoreResult> => {
    const { gi, jsx } = input;
    const sharing = shareGiStore(input);
    const girPath = await resolveSearchPath(input, sharing?.libraries ?? input.libraries);
    const shared = sharing && leaveOutUninstalled(sharing, gi.owner, girPath);
    const libraries = shared?.libraries ?? input.libraries;
    const isMissing = [gi, jsx].some((store) => store !== undefined && !hasExportedFiles(store.storeDir));
    const isForced = input.isForced === true || isMissing || !hasStoreLayout(gi, jsx);
    const options = { ...input, libraries, girPath, isForced };
    repairStores(gi, jsx);
    let library: Library | undefined;
    const loadLibrary = (): Library => (library ??= Library.load(libraries, girPath, options.future));
    const { store, isRegenerated, namespaces, ...files } = emitGiStore(options, isMissing, loadLibrary);
    const prepared: PreparedStores = { gi: store, jsx: undefined };

    try {
        const jsxResult = await emitJsxStore(options, loadLibrary, isRegenerated);
        prepared.jsx = jsxResult.store;
        publishPreparedStores(options, prepared, shared);

        if (shared !== null) {
            registerSharedProjects(gi, shared.projects, [...files.girFiles, ...files.typelibFiles]);
        }

        return {
            isRegenerated: isRegenerated || prepared.jsx !== undefined,
            namespaces,
            intrinsicElements: jsxResult.intrinsicElementCount,
        };
    } catch (error) {
        discardPreparedStore(prepared.gi);
        discardPreparedStore(prepared.jsx);
        throw error;
    }
};

export {
    runCodegen,
    runGlCodegen,
    runWorkspaceCodegen,
    type CodegenRunnerOptions,
    type CodegenRunnerResult,
    type ProjectBindings,
    type WorkspaceProject,
};
