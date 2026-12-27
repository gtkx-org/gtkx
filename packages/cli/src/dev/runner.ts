import type { EnvironmentModuleGraph, EnvironmentModuleNode, InlineConfig, Plugin, ViteDevServer } from "vite";
import { APPLICATION_ID_IN_USE, CONSTRUCT_ONLY_PROP_CHANGE, error, errorCode, formatCauses, warn } from "@gtkx/utils";
import { statSync } from "node:fs";
import { join } from "node:path";
import { isCatalogSource } from "../i18n/catalogs.js";
import { type ImportScan, scanProjectImports } from "../internal/import-scan.js";
import { loadModuleExclusively, withExclusiveLoad } from "../internal/module-loads.js";
import type { ProjectViteOptions } from "../internal/project-vite-options.js";
import { type RuntimeImports, sourceLanguage } from "../internal/source-imports.js";
import type { WorkerSource } from "../internal/worker-files.js";
import {
    entrySchemaFiles,
    importedSchemas,
    projectSchemaFiles,
    requireStagedSchema,
    SCHEMA_SUFFIX,
    stagedSchemaFiles,
    withCompiledSchemas,
} from "../settings/schema.js";
import { createStorybookSession, type StorybookSession } from "../storybook/session.js";
import { isUrlSpecifier } from "../vite-plugins/asset-specifier.js";
import { INJECTED_CSS_ID_RE, injectedCssId, injectedCssPath } from "../vite-plugins/css.js";
import { REFRESH_REG } from "../vite-plugins/fast-refresh/refresh-filter.js";
import { REL_SEPARATOR, toVirtualId } from "../vite-plugins/resource-shared.js";
import { stripQuery } from "../vite-plugins/strip-query.js";
import { WAITING_FOR_CHANGE } from "./bootstrap.js";
import { createChangeQueue, type WatchedChange } from "./change-queue.js";
import { createFailureTracker, type FailureTracker } from "./failure-tracker.js";
import { checkDevCatalogs } from "./locale-dir.js";
import { needsRestartForImports, readRuntimeImports } from "./import-changes.js";
import { isMissingImport, missingImportName } from "./missing-import.js";
import { createModuleLoader, type DevModuleLoader } from "./module-loader.js";
import { createRefreshTracker, type RefreshTracker } from "./refresh-tracker.js";
import { getRegisteringModule, isRepeatedRegistration } from "./type-registration.js";
import {
    createDevLogger,
    createDevServerConfig,
    createProjectWatch,
    type DevLogger,
    type DevServerWatchEvent,
    isServerConfigFile,
    keepLoadedModules,
    keepServer,
} from "./vite-dev-server.js";

type LoadAppModule = (id: string) => Promise<Record<string, unknown>>;
type ApplicationState = "primary" | "remote" | "shutDown" | "unregistered";

type DevRunnerDeps = {
    createServer(config: InlineConfig): Promise<ViteDevServer>;
    waitForApplicationId(timeoutMs: number, shouldKeepWaiting: () => boolean): Promise<string | null>;
    translationDomain: string;
    mcpApplicationId: string;
    startMcpClient(
        applicationId: string,
        loadAppModule: LoadAppModule,
        reportUncaughtError: (cause: unknown) => void,
    ): Promise<unknown>;
    stopMcpClient(): void;
    disconnectDevTools(): void;
    reportApplicationError(cause: unknown): void;
    watchApplicationRuns(): void;
    watchApplicationShutdown(onShutdown: () => void): void;
    watchApplicationRelaunch(onRelaunch: (args: string[]) => void): void;
    watchUncaughtErrors(onUncaughtError: (cause: unknown) => void, isShuttingDown: () => boolean): void;
    hasApplicationErrorHandler(): boolean;
    watchWorkerSources(sources: Map<string, WorkerSource>, onChange: (change: WatchedChange) => void): void;
    isWorkerSourceEdited(source: WorkerSource): boolean;
    getApplicationRegistrationState(): ApplicationState;
    /** When the runner began to read the project, in milliseconds since the epoch. */
    startedAt: number;
    hasStoreChanged(): boolean;
    installShutdownHandlers(onSignal: (signal: NodeJS.Signals) => void): void;
    hasApplicationSignalHandler(signal: NodeJS.Signals): boolean;
    quitDefaultApplication(): void;
    performRefresh: () => void;
    isRefreshBoundary(module: Record<string, unknown>): boolean;
    incompatibleExportName(module: Record<string, unknown>): string | null;
    staleExportName(previous: Record<string, unknown>, current: Record<string, unknown>): string | null;
    readFileRevision(path: string): Promise<string>;
    isLoadedCatalogCurrent(path: string): boolean;
    hasUnstagedFontImport(root: string, path: string): boolean;
    deployOutDir: string | undefined;
    projectViteOptions: ProjectViteOptions;
    plugins(entryPath: string): Plugin[];
    log(message: string): void;
    announceStarted(): void;
    announceRelaunch(args: string[]): void;
    announceSignalHandled(): void;
    exit(code: number): never;
    exitWhenIdle(code: number): void;
    restart(): Promise<never>;
};

type DevRunner = {
    run(entryPath: string): Promise<void>;
};

type DevRunnerOptions = {
    storybookConfig?: string | undefined;
};

type ShutdownController = {
    isShuttingDown: () => boolean;
    isRestarting: () => boolean;
    beginRestart: () => void;
    shutdown: (requestQuit: () => void) => Promise<void>;
};

type TrackedModules = {
    imports: Map<string, RuntimeImports>;
    registrations: Set<string>;
    requested: Set<string>;
    stylesheets: Set<string>;
    importScan: ImportScan;
};

type DevSession = TrackedModules & {
    server: ViteDevServer;
    loader: DevModuleLoader;
    moduleGraph: EnvironmentModuleGraph;
    entryPath: string;
    deps: DevRunnerDeps;
    controller: ShutdownController;
    refreshTracker: RefreshTracker;
    failure: FailureTracker;
    pendingSaves: Map<string, string>;
    /** The modules whose last import an edit dropped, which stay loaded until the next process. */
    unimported: Set<EnvironmentModuleNode>;
    schemaFiles: Set<string>;
    savedSchemas: Set<string>;
    workerSources: Map<string, WorkerSource>;
    hasPendingCatalogChange: boolean;
    isParked: boolean;
    keepsApplicationOnError: boolean;
    storybook: StorybookSession | undefined;
};

type RefreshPlan = {
    invalidated: Set<EnvironmentModuleNode>;
    boundaries: Set<EnvironmentModuleNode>;
};

type RefreshWalk = {
    session: DevSession;
    rejected: ReadonlySet<EnvironmentModuleNode>;
    visited: Set<EnvironmentModuleNode>;
    plan: RefreshPlan;
};

type LoadedModules = Map<EnvironmentModuleNode, Record<string, unknown>>;

const APPLICATION_MOUNT_TIMEOUT_MS = 10_000;
const LOAD_ATTEMPT_LIMIT = 5;
const WATCH_EVENTS: DevServerWatchEvent[] = ["add", "change", "unlink"];
const SKIP_REASON = `did not settle in ${String(LOAD_ATTEMPT_LIMIT)} attempts; save it again to patch the window.`;
const DROPPED_REFRESH = "Fast Refresh dropped";
const REFRESH_DROP_REASONS: ReadonlyMap<string, string> = new Map([
    [CONSTRUCT_ONLY_PROP_CHANGE, "the edit changed a construct-only prop, which only a newly built element accepts"],
    [APPLICATION_ID_IN_USE, "the edit remounted the application element, whose ID only a new process can register"],
]);
const NONE_REJECTED: ReadonlySet<EnvironmentModuleNode> = new Set();

/** What to print of `cause`: Vite logs the error of a module it loads without its causes. */
const unreportedDetail = (server: ViteDevServer, cause: unknown): unknown =>
    cause instanceof Error && server.config.logger.hasErrorLogged(cause)
        ? `${cause.message.replace(/\n.*/s, "")}${formatCauses(cause)}`
        : cause;

const STOPPED_FAILURE = "Application error; stopped the application. Fix the error and save again to restart it.";
const KEPT_FAILURE = "Application error; keeping the dev server up. Fix the error and save again.";

const announceFailure = (server: ViteDevServer, cause: unknown, keepsApplicationOnError: boolean): void => {
    error(keepsApplicationOnError ? KEPT_FAILURE : STOPPED_FAILURE, unreportedDetail(server, cause));
};

const restartProcess = (session: DevSession): Promise<never> => {
    session.controller.beginRestart();
    session.deps.log("Full restart (process restart)");

    return session.deps.restart();
};

const didPass = async (check: Promise<void>, failure: string): Promise<boolean> => {
    try {
        await check;
    } catch (error_) {
        error(`${failure}; keeping the current application.`, error_);

        return false;
    }

    return true;
};

/** Restarts the process, unless catalogs or schemas that changed are broken: the next process could not load them. */
const requestRestart = async (session: DevSession): Promise<void> => {
    if (
        (!session.hasPendingCatalogChange || (await didPass(checkCatalogs(session), "Translation catalogs failed"))) &&
        (changedSchemas(session).size === 0 || (await didPass(checkSchemas(session), "Schema compilation failed")))
    ) {
        await restartProcess(session);
    }
};

const restartForRegistration = (session: DevSession, module: EnvironmentModuleNode, cause: unknown): Promise<void> => {
    const { file, url } = getRegisteringModule(module, cause);
    session.deps.log(`GObject type registered again: ${file ?? url}`);

    return requestRestart(session);
};

const droppedRefreshReason = (session: DevSession, cause: unknown): string | undefined => {
    const code = errorCode(cause);

    return session.refreshTracker.isRefreshing() && code !== undefined ? REFRESH_DROP_REASONS.get(code) : undefined;
};

const stopFailedApplication = (session: DevSession, cause: unknown): void => {
    if (session.controller.isRestarting()) {
        return;
    }

    const dropReason = droppedRefreshReason(session, cause);

    if (dropReason !== undefined) {
        warn(`${DROPPED_REFRESH}: ${dropReason}`);
        void restartProcess(session);

        return;
    }

    if (session.keepsApplicationOnError) {
        session.failure.report(cause);

        return;
    }

    session.failure.fail(cause);
    session.deps.quitDefaultApplication();
};

const parkSession = (session: DevSession): void => {
    if (session.isParked) {
        return;
    }

    session.isParked = true;
    session.deps.log(WAITING_FOR_CHANGE);
};

const isLoaded = (module: EnvironmentModuleNode): boolean => module.ssrModule !== null;

const isRequested = (session: DevSession, module: EnvironmentModuleNode): boolean =>
    isLoaded(module) || (module.id !== null && session.requested.has(module.id));

/** Tells whether the application runs the module or is still loading it, perhaps with the code from before a save. */
const isInUse = (session: DevSession, module: EnvironmentModuleNode): boolean =>
    isLoaded(module) || (isRequested(session, module) && module.ssrError === null);

const isUnused = (session: DevSession, module: EnvironmentModuleNode): boolean =>
    !isInUse(session, module) || (module.importers.size === 0 && session.unimported.has(module));

const registersComponents = ({ session, rejected }: RefreshWalk, module: EnvironmentModuleNode): boolean =>
    isLoaded(module) &&
    module.id !== null &&
    module.importers.size > 0 &&
    session.registrations.has(module.id) &&
    !rejected.has(module);

/**
 * Lists the importers that hold what `module` last exported or threw. One that has yet to call its `import()` of the
 * module holds neither, and loads the saved code when it does.
 */
const importersHolding = (session: DevSession, module: EnvironmentModuleNode): EnvironmentModuleNode[] =>
    isRequested(session, module)
        ? [...module.importers]
        : [...module.importers].filter((importer) => !importer.transformResult?.dynamicDeps?.includes(module.url));

const reachesBoundaries = (walk: RefreshWalk, module: EnvironmentModuleNode): boolean => {
    const isBoundary = registersComponents(walk, module);

    if (isBoundary) {
        walk.plan.boundaries.add(module);
    } else if (module.importers.size === 0 && !isUnused(walk.session, module)) {
        return false;
    }

    return importersHolding(walk.session, module).every((importer) => {
        if (walk.visited.has(importer) || (isBoundary && isInUse(walk.session, importer))) {
            return true;
        }

        walk.visited.add(importer);
        walk.plan.invalidated.add(importer);

        return reachesBoundaries(walk, importer);
    });
};

const planPropagation = (
    session: DevSession,
    sources: readonly EnvironmentModuleNode[],
    rejected: ReadonlySet<EnvironmentModuleNode>,
): RefreshPlan | null => {
    const walk: RefreshWalk = {
        session,
        rejected,
        visited: new Set(sources),
        plan: { invalidated: new Set(), boundaries: new Set() },
    };
    const isReached = sources.every((source) => reachesBoundaries(walk, source));

    return isReached && (walk.plan.boundaries.size > 0 || sources.every((source) => isUnused(session, source)))
        ? walk.plan
        : null;
};

const planChange = (session: DevSession, changed: readonly EnvironmentModuleNode[]): RefreshPlan | null => {
    const plan = planPropagation(session, changed, NONE_REJECTED);

    return plan && { ...plan, invalidated: plan.invalidated.union(new Set(changed)) };
};

const savedModules = (session: DevSession, changedPath: string): EnvironmentModuleNode[] => {
    const modules = [...(session.moduleGraph.getModulesByFile(changedPath) ?? [])];
    const used = modules.filter((module) => isInUse(session, module));

    return used.length > 0 ? used : modules;
};

const invalidatePlan = (session: DevSession, plan: RefreshPlan): void => {
    for (const module of plan.invalidated) {
        session.moduleGraph.invalidateModule(module);
    }
};

/**
 * Loads each boundary of the plan, and throws the first error after the others loaded: a later save that fixes the
 * failed one loads only that one. A repeated registration restarts the application instead.
 */
const loadBoundaries = async (session: DevSession, plan: RefreshPlan): Promise<LoadedModules> => {
    const loaded: LoadedModules = new Map();
    let failure: { boundary: EnvironmentModuleNode; cause: unknown } | undefined;

    for (const boundary of plan.boundaries) {
        try {
            loaded.set(boundary, await session.loader.load(boundary.url));
        } catch (error_) {
            failure ??= { boundary, cause: error_ };
        }
    }

    if (failure !== undefined) {
        if (isRepeatedRegistration(failure.cause) && !session.controller.isShuttingDown()) {
            await restartForRegistration(session, failure.boundary, failure.cause);
        }

        throw failure.cause;
    }

    return loaded;
};

const loadPlan = (session: DevSession, changedPath: string, plan: RefreshPlan): Promise<LoadedModules | null> =>
    withExclusiveLoad(session.loader, async () => {
        const revision = await session.deps.readFileRevision(changedPath);
        const imported = [...plan.invalidated].flatMap((module) => [...module.importedModules]);

        invalidatePlan(session, plan);

        const loaded = await loadBoundaries(session, plan).finally(() => {
            for (const module of imported.filter(({ importers }) => importers.size === 0)) {
                session.unimported.add(module);
            }
        });

        for (const { file, transformResult } of plan.invalidated) {
            if (file !== null && transformResult !== null && session.imports.has(file)) {
                recordImports(session.imports, file);
            }
        }

        return (await session.deps.readFileRevision(changedPath)) === revision ? loaded : null;
    });

const loadSettledPlan = async (
    session: DevSession,
    changedPath: string,
    plan: RefreshPlan,
): Promise<LoadedModules | null> => {
    for (let round = 0; round < LOAD_ATTEMPT_LIMIT && !session.controller.isShuttingDown(); round++) {
        const loaded = await loadPlan(session, changedPath, plan);

        if (loaded) {
            return loaded;
        }
    }

    return null;
};

const droppedExportName = (previous: Record<string, unknown>, current: Record<string, unknown>): string | null => {
    const kept = new Set(Object.keys(current));

    for (const name of Object.keys(previous)) {
        if (!kept.has(name)) {
            return name;
        }
    }

    return null;
};

const unpatchedExportReason = (
    session: DevSession,
    previous: Record<string, unknown> | null,
    current: Record<string, unknown> | undefined,
): string | null => {
    if (!previous || !current) {
        return null;
    }

    const dropped = droppedExportName(previous, current);

    if (dropped !== null) {
        return `no longer exports ${dropped}, which its importers still hold`;
    }

    const stale = session.deps.staleExportName(previous, current);

    if (stale === null) {
        return null;
    }

    return `renamed the component it exports as ${stale}, which the window is still rendering`;
};

const rejectBoundaries = (session: DevSession, loaded: LoadedModules): EnvironmentModuleNode[] => {
    const rejected = [...loaded].filter(([, moduleExports]) => !session.deps.isRefreshBoundary(moduleExports));

    for (const [module, moduleExports] of rejected) {
        const name = session.deps.incompatibleExportName(moduleExports);

        if (name !== null) {
            warn(
                `${module.file ?? module.url} exports ${name}, which is not a component; move it to another module to refresh in place`,
            );
        }
    }

    return rejected.map(([module]) => module);
};

const unpatchedReason = (
    session: DevSession,
    previous: ReadonlyMap<EnvironmentModuleNode, Record<string, unknown> | null>,
    loaded: LoadedModules,
): string | null => {
    for (const [module, moduleExports] of previous) {
        const reason = unpatchedExportReason(session, moduleExports, loaded.get(module));

        if (reason !== null) {
            return `${module.file ?? module.url} ${reason}`;
        }
    }

    return null;
};

const completeRefresh = async (session: DevSession, changedPath: string, unpatched: string | null): Promise<void> => {
    if (unpatched !== null) {
        warn(`${DROPPED_REFRESH}: ${unpatched}`);
        await requestRestart(session);

        return;
    }

    session.pendingSaves.delete(changedPath);
    session.deps.log("Running Fast Refresh...");
    session.deps.performRefresh();
    session.deps.log("Fast Refresh complete");
};

const refreshChangedModules = async (
    session: DevSession,
    changedPath: string,
    changed: readonly EnvironmentModuleNode[],
): Promise<void> => {
    const previous = new Map(changed.map((module) => [module, module.ssrModule]));
    const rejected: Set<EnvironmentModuleNode> = new Set();
    let plan = planChange(session, changed);

    while (plan !== null) {
        if (plan.boundaries.size === 0) {
            invalidatePlan(session, plan);

            return;
        }

        const loaded = await loadSettledPlan(session, changedPath, plan);

        if (session.controller.isShuttingDown()) {
            return;
        }

        if (!loaded) {
            warn(`Fast Refresh skipped: ${changedPath} ${SKIP_REASON}`);

            return;
        }

        const rejectedNow = rejectBoundaries(session, loaded);

        if (rejectedNow.length === 0) {
            await completeRefresh(session, changedPath, unpatchedReason(session, previous, loaded));

            return;
        }

        for (const module of rejectedNow) {
            rejected.add(module);
        }

        plan = planPropagation(session, rejectedNow, rejected);
    }

    await requestRestart(session);
};

const applyModuleChange = async (session: DevSession, changedPath: string): Promise<void> => {
    const changed = savedModules(session, changedPath);

    if (changed.length === 0) {
        return;
    }

    session.deps.log(`File changed: ${changedPath}`);

    if (session.failure.isDown()) {
        await requestRestart(session);

        return;
    }

    await refreshChangedModules(session, changedPath, changed);
};

const replaceStylesheet = async (
    session: DevSession,
    changedPath: string,
    stylesheet: EnvironmentModuleNode,
): Promise<void> => {
    session.deps.log(`Stylesheet changed: ${changedPath}`);

    if (session.failure.isDown()) {
        await requestRestart(session);

        return;
    }

    try {
        await withExclusiveLoad(session.loader, async () => {
            session.moduleGraph.invalidateModule(stylesheet);
            await session.loader.load(stylesheet.url);
        });
    } catch (error_) {
        error("Hot reload failed:", unreportedDetail(session.server, error_));
    }
};

const awaitMissingImport = (session: DevSession, changedPath: string, cause: unknown): void => {
    const missingName = missingImportName(cause);

    if (missingName === null) {
        session.pendingSaves.delete(changedPath);

        return;
    }

    session.pendingSaves.set(changedPath, missingName);
};

const reportFailedRefresh = (session: DevSession, changedPaths: string[], cause: unknown): void => {
    if (session.controller.isShuttingDown()) {
        return;
    }

    for (const changedPath of changedPaths) {
        awaitMissingImport(session, changedPath, cause);
    }

    error("Hot reload failed:", unreportedDetail(session.server, cause));
};

const applySave = async (session: DevSession, changedPath: string): Promise<void> => {
    try {
        await applyModuleChange(session, changedPath);
    } catch (error_) {
        reportFailedRefresh(session, [changedPath], error_);
    }
};

const savesAwaiting = (session: DevSession, createdPath: string): string[] =>
    [...session.pendingSaves]
        .filter(([, missingName]) => isMissingImport(createdPath, missingName))
        .map(([changedPath]) => changedPath);

/** Lists the modules that failed to load because the created file was missing. */
const modulesAwaiting = (session: DevSession, createdPath: string): EnvironmentModuleNode[] =>
    session.moduleGraph.idToModuleMap
        .values()
        .filter(({ ssrError }) => {
            const missingName = missingImportName(ssrError);

            return missingName !== null && isMissingImport(createdPath, missingName);
        })
        .toArray();

/**
 * Refreshes the saves that wait for the created file together with the modules that failed without it: each of those
 * keeps the import that it could not resolve until it loads again.
 */
const retryFailedLoads = async (
    session: DevSession,
    createdPath: string,
    waiting: string[],
    failed: EnvironmentModuleNode[],
): Promise<void> => {
    for (const changedPath of waiting) {
        if (session.controller.isShuttingDown() || (await didRestartForImports(session, changedPath))) {
            return;
        }

        session.pendingSaves.delete(changedPath);
        session.deps.log(`Retrying pending save: ${changedPath}`);
    }

    const saved = waiting.flatMap((changedPath) => savedModules(session, changedPath));

    try {
        await refreshChangedModules(session, createdPath, [...new Set([...saved, ...failed])]);
    } catch (error_) {
        reportFailedRefresh(session, waiting, error_);
    }
};

const handleFileCreate = async (session: DevSession, createdPath: string): Promise<void> => {
    const waiting = savesAwaiting(session, createdPath);
    const failed = modulesAwaiting(session, createdPath);

    if (waiting.length + failed.length === 0) {
        return;
    }

    session.deps.log(`File created: ${createdPath}`);

    if (session.failure.isDown()) {
        await requestRestart(session);

        return;
    }

    await retryFailedLoads(session, createdPath, waiting, failed);
};

const handleFileRemove = async (session: DevSession, removedPath: string): Promise<void> => {
    const module = session.moduleGraph.getModuleById(removedPath);

    if (!module) {
        return;
    }

    if (module.importers.size === 0 && isUnused(session, module)) {
        session.moduleGraph.invalidateModule(module);

        return;
    }

    session.deps.log(`File removed: ${removedPath}`);
    await requestRestart(session);
};

const createShutdownController = (
    server: ViteDevServer,
    loader: DevModuleLoader,
    deps: DevRunnerDeps,
    logger: DevLogger,
): ShutdownController => {
    let isShuttingDown = false;
    let isRestarting = false;
    let closing: Promise<void> | undefined;

    const close = async (requestQuit: () => void): Promise<void> => {
        logger.silenceErrors();
        requestQuit();
        deps.stopMcpClient();
        deps.disconnectDevTools();
        await loader.close();
        await server.close();
    };

    return {
        isShuttingDown: () => isShuttingDown,
        isRestarting: () => isRestarting,
        beginRestart: () => {
            isRestarting = true;
            logger.silenceErrors();
        },
        shutdown: (requestQuit) => {
            isShuttingDown = true;
            closing ??= close(requestQuit);

            return closing;
        },
    };
};

const restartForServerConfig = async (session: DevSession, changedPath: string): Promise<void> => {
    session.deps.log(`Server config changed: ${changedPath}`);
    await requestRestart(session);
};

const restartForFont = async (session: DevSession, changedPath: string): Promise<void> => {
    session.deps.log(`Font import changed: ${changedPath}`);
    await requestRestart(session);
};

const restartForCatalog = async (session: DevSession, changedPath: string): Promise<void> => {
    if (session.deps.isLoadedCatalogCurrent(changedPath)) {
        return;
    }

    session.deps.log(`Translation catalog changed: ${changedPath}`);
    session.hasPendingCatalogChange = true;
    await requestRestart(session);
};

const checkCatalogs = (session: DevSession): Promise<void> =>
    checkDevCatalogs(session.server.config.root, session.deps.translationDomain);

const loadedSchemas = (session: DevSession): Map<string, string> =>
    importedSchemas(session.importScan.getImports().filter(({ importer }) => session.imports.has(importer)));

const currentSchemaFiles = (session: DevSession): Set<string> =>
    new Set([
        ...projectSchemaFiles(session.server.config.root, session.importScan.getImports()),
        ...loadedSchemas(session).keys(),
    ]);

/** Lists the schemas that were saved, deleted, newly imported or no longer imported since the process started. */
const changedSchemas = (session: DevSession): Set<string> =>
    currentSchemaFiles(session).symmetricDifference(session.schemaFiles).union(session.savedSchemas);

const checkSchemas = async (session: DevSession): Promise<void> => {
    const { config, environments } = session.server;
    const imports = session.importScan.getImports();
    const loaded = loadedSchemas(session);
    const entrySchemas = await entrySchemaFiles(environments.ssr, session.entryPath, imports);

    for (const filePath of loaded.keys()) {
        requireStagedSchema(config.root, imports, entrySchemas, filePath);
    }

    withCompiledSchemas([...loaded.keys(), ...stagedSchemaFiles(config.root, imports)], loaded, () => undefined);
};

const hasChangedSchemaInputs = (session: DevSession, change: WatchedChange): boolean => {
    const isSchemaFile = change.path.endsWith(SCHEMA_SUFFIX);

    if (!isSchemaFile && sourceLanguage(change.path) === undefined) {
        return false;
    }

    session.importScan.update(change.path);

    if (isSchemaFile && (session.schemaFiles.has(change.path) || currentSchemaFiles(session).has(change.path))) {
        session.savedSchemas.add(change.path);
    }

    return (
        !session.importScan.getUnparsed().some((path) => session.imports.has(path)) && changedSchemas(session).size > 0
    );
};

const restartForSchemas = async (session: DevSession): Promise<void> => {
    session.deps.log(`Settings schemas changed: ${[...changedSchemas(session)].join(", ")}`);
    await requestRestart(session);
};

const didRestartForWorker = async (session: DevSession, change: WatchedChange): Promise<boolean> => {
    const source = session.workerSources.get(change.path);

    if (source === undefined || !session.deps.isWorkerSourceEdited(source)) {
        return false;
    }

    session.deps.log(`Worker or child module ${change.event}: ${change.path}`);
    await requestRestart(session);

    return true;
};

const requestedStylesheetFor = (session: DevSession, path: string): EnvironmentModuleNode | undefined =>
    session.stylesheets.has(path) ? session.moduleGraph.getModuleById(injectedCssId(path)) : undefined;

const hasLoadedFileModule = (session: DevSession, path: string): boolean =>
    session.moduleGraph.getModulesByFile(path)?.values().some(isLoaded) ?? false;

const didRestartForStylesheet = async (session: DevSession, change: WatchedChange): Promise<boolean> => {
    if (change.event === "change" || !requestedStylesheetFor(session, change.path)) {
        return false;
    }

    session.deps.log(`Stylesheet ${change.event}: ${change.path}`);
    await requestRestart(session);

    return true;
};

const didRestartForAsset = async (session: DevSession, change: WatchedChange): Promise<boolean> => {
    const fileModules = session.moduleGraph.getModulesByFile(change.path);
    const resourcePrefix = toVirtualId(change.path) + REL_SEPARATOR;
    const isResource = session.moduleGraph.idToModuleMap.keys().some((id) => id.startsWith(resourcePrefix));

    if (isResource || fileModules?.values().some((module) => module.id !== null && isUrlSpecifier(module.id))) {
        session.deps.log(`Asset ${change.event}: ${change.path}`);
        await requestRestart(session);

        return true;
    }

    return false;
};

const recordImports = (imports: Map<string, RuntimeImports>, path: string): void => {
    const current = readRuntimeImports(path);

    if (current !== null) {
        imports.set(path, current);
    }
};

const didRestartForImports = async (session: DevSession, path: string): Promise<boolean> => {
    const { importScan, imports, server } = session;
    const previous = imports.get(path);
    const current = previous === undefined ? null : readRuntimeImports(path);

    if (
        previous === undefined ||
        current === null ||
        !(await needsRestartForImports(server.environments.ssr, importScan.getImports(), { path, previous, current }))
    ) {
        return false;
    }

    session.deps.log(`Module imports changed: ${path}`);
    await requestRestart(session);

    return true;
};

const didRestartForChange = async (session: DevSession, change: WatchedChange): Promise<boolean> => {
    const { root } = session.server.config;

    if (hasChangedSchemaInputs(session, change)) {
        await restartForSchemas(session);

        return true;
    }

    if (isCatalogSource(root, change.path)) {
        await restartForCatalog(session, change.path);

        return true;
    }

    if (isServerConfigFile(session.server.config, change.path)) {
        await restartForServerConfig(session, change.path);

        return true;
    }

    if (change.event !== "unlink" && session.deps.hasUnstagedFontImport(root, change.path)) {
        await restartForFont(session, change.path);

        return true;
    }

    return (
        (await didRestartForWorker(session, change)) ||
        (await didRestartForStylesheet(session, change)) ||
        (await didRestartForAsset(session, change)) ||
        didRestartForImports(session, change.path)
    );
};

const applyChange = async (session: DevSession, change: WatchedChange): Promise<void> => {
    if (session.controller.isShuttingDown() || (await didRestartForChange(session, change))) {
        return;
    }

    const hasUpdatedStories = await session.storybook?.handleChange(change);

    if (change.event === "add") {
        await handleFileCreate(session, change.path);

        return;
    }

    if (hasUpdatedStories) {
        return;
    }

    if (change.event === "unlink") {
        await handleFileRemove(session, change.path);

        return;
    }

    const stylesheet = requestedStylesheetFor(session, change.path);

    if (!stylesheet || hasLoadedFileModule(session, change.path)) {
        await applySave(session, change.path);
    }

    if (stylesheet) {
        await replaceStylesheet(session, change.path, stylesheet);
    }
};

const watchProjectFiles = (session: DevSession): void => {
    const queue = createChangeQueue((change) => applyChange(session, change));

    for (const event of WATCH_EVENTS) {
        session.server.watcher.on(event, (path: string) => {
            queue.enqueue({ event, path });
        });
    }

    session.deps.watchWorkerSources(session.workerSources, (change) => {
        queue.enqueue(change);
    });
};

/** Reports the files that were saved after the runner began to read the project, before its watcher could. */
const reportMissedSaves = ({ server: { watcher }, deps: { startedAt } }: DevSession): void => {
    for (const [directory, names] of Object.entries(watcher.getWatched())) {
        for (const path of names.map((name) => join(directory, name))) {
            const stats = statSync(path, { throwIfNoEntry: false });

            if (stats?.isFile() && stats.ctimeMs > startedAt) {
                watcher.emit("change", path);
            }
        }
    }
};

const closeSession = async (session: DevSession, requestQuit = (): void => undefined): Promise<boolean> => {
    try {
        await session.controller.shutdown(requestQuit);
    } catch (error_) {
        error("Error closing server:", error_);

        return false;
    }

    return true;
};

const applicationExitCode = (): number => Number(process.exitCode ?? 0);

const stopWithApplicationStatus = async (session: DevSession): Promise<void> => {
    if (!(await closeSession(session))) {
        session.deps.exit(1);
    }

    session.deps.exitWhenIdle(applicationExitCode());
};

const stopForSignal = async (session: DevSession): Promise<void> => {
    const isClosed = await closeSession(session, () => {
        session.deps.quitDefaultApplication();
    });
    session.deps.exit(isClosed ? 0 : 1);
};

/** Stops the runner. If the running application listens for the signal itself, waits until the application quits. */
const onShutdownSignal =
    (session: DevSession): ((signal: NodeJS.Signals) => void) =>
    (signal) => {
        const { deps } = session;

        if (deps.getApplicationRegistrationState() !== "primary" || !deps.hasApplicationSignalHandler(signal)) {
            void stopForSignal(session);

            return;
        }

        deps.announceSignalHandled();
        deps.watchApplicationShutdown(() => {
            void stopWithApplicationStatus(session);
        });
    };

const isSessionInactive = (session: DevSession): boolean => {
    if (session.controller.isShuttingDown() || session.controller.isRestarting()) {
        return true;
    }

    if (!session.failure.isDown()) {
        return false;
    }

    parkSession(session);

    return true;
};

const stopForApplicationQuit = async (session: DevSession): Promise<void> => {
    session.deps.log("Application quit - stopping dev runner...");
    await stopWithApplicationStatus(session);
};

const restartForRelaunch = async (session: DevSession, args: string[]): Promise<void> => {
    session.deps.log("Application asked to start again");
    session.deps.announceRelaunch(args);
    await stopWithApplicationStatus(session);
};

const settleUnmount = (session: DevSession, wasRefreshing: boolean): void => {
    if (isSessionInactive(session)) {
        return;
    }

    if (!wasRefreshing) {
        void stopForApplicationQuit(session);

        return;
    }

    session.deps.log("Application unmounted during Fast Refresh");
    void restartProcess(session);
};

const handleApplicationShutdown = (session: DevSession): void => {
    if (isSessionInactive(session)) {
        return;
    }

    const wasRefreshing = session.refreshTracker.isRefreshing();

    session.failure.settleUnmount(() => {
        settleUnmount(session, wasRefreshing);
    });
};

const onApplicationShutdown =
    (session: DevSession): (() => void) =>
    () => {
        handleApplicationShutdown(session);
    };

const startMcpClient = async (session: DevSession, applicationId: string): Promise<void> => {
    const { deps, loader } = session;
    await deps.startMcpClient(
        applicationId,
        (id) => loadModuleExclusively(loader, id),
        (cause) => {
            if (!deps.hasApplicationErrorHandler()) {
                stopFailedApplication(session, cause);
            }
        },
    );
};

const connectApplication = async (session: DevSession, applicationId: string): Promise<void> => {
    session.deps.log(`Connected application ID: ${applicationId}`);
    await startMcpClient(session, applicationId);
};

const stopForStoppedApplication = async (session: DevSession, registrationState: ApplicationState): Promise<void> => {
    if (session.failure.hasReported()) {
        session.deps.log("Application stopped before the dev runner attached.");
        session.failure.fail();

        return;
    }

    if (registrationState === "shutDown") {
        return;
    }

    if (applicationExitCode() !== 0) {
        session.deps.log(
            "Application did not start: it rejected its command line or could not register its ID - stopping dev runner...",
        );
    }

    await stopWithApplicationStatus(session);
};

const connectLiveApplication = async (session: DevSession, applicationId: string): Promise<void> => {
    const registrationState = session.deps.getApplicationRegistrationState();

    if (registrationState === "primary") {
        await connectApplication(session, applicationId);

        return;
    }

    if (registrationState === "remote") {
        await stopWithApplicationStatus(session);

        return;
    }

    await stopForStoppedApplication(session, registrationState);
};

const attachApplication = async (session: DevSession): Promise<void> => {
    const { controller, deps, failure } = session;

    const liveApplicationId = await deps.waitForApplicationId(
        APPLICATION_MOUNT_TIMEOUT_MS,
        () => !failure.isDown() && !controller.isShuttingDown(),
    );

    if (controller.isShuttingDown()) {
        return;
    }

    if (failure.isDown()) {
        await startMcpClient(session, deps.mcpApplicationId);

        return;
    }

    if (liveApplicationId === null) {
        deps.log("Entry did not mount an application - MCP client not started.");

        return;
    }

    await connectLiveApplication(session, liveApplicationId);
};

const loadEntry = async (
    session: DevSession,
    entryPath: string,
    storybookConfig: string | undefined,
): Promise<void> => {
    session.deps.log(`Loading entry: ${entryPath}`);

    try {
        const entry = await loadModuleExclusively(session.loader, entryPath);
        if (storybookConfig !== undefined) {
            session.storybook = createStorybookSession(session.server, session.loader, entry, storybookConfig, {
                log: (message) => session.deps.log(message),
                isRefreshBoundary: (module) => session.deps.isRefreshBoundary(module),
                restartForRegistration: (module, cause) => restartForRegistration(session, module, cause),
            });
            await session.storybook.initialize();
        }
    } catch (error_) {
        if (session.controller.isShuttingDown() || session.controller.isRestarting()) {
            session.failure.fail();

            return;
        }

        awaitMissingImport(session, entryPath, error_);
        session.failure.fail(error_);
    }
};

const hasApplicationStopped = (registrationState: ApplicationState): boolean =>
    registrationState === "shutDown" || registrationState === "unregistered";

const isApplicationLost = (session: DevSession): boolean =>
    session.failure.hasReported() && hasApplicationStopped(session.deps.getApplicationRegistrationState());

const announceReady = (session: DevSession): void => {
    if (isApplicationLost(session)) {
        session.failure.fail();
    }

    if (isSessionInactive(session) || session.deps.getApplicationRegistrationState() === "shutDown") {
        return;
    }

    session.deps.log("HMR enabled - watching for changes...");
    session.deps.announceStarted();
};

const trackModuleImports = ({ imports, importScan, requested }: TrackedModules): Plugin => ({
    name: "gtkx:dev-imports",
    enforce: "pre",
    load(id) {
        requested.add(id);
    },
    transform(_code, id) {
        const path = stripQuery(id);
        // Vite skips `load` above when a plugin of the project loads the module.
        requested.add(id);
        importScan.update(path);

        if (sourceLanguage(path) !== undefined && !imports.has(path)) {
            recordImports(imports, path);
        }
    },
});

const trackStylesheets = ({ imports, stylesheets }: TrackedModules): Plugin => ({
    name: "gtkx:dev-stylesheets",
    enforce: "pre",
    load: {
        filter: { id: INJECTED_CSS_ID_RE },

        handler(id) {
            const path = injectedCssPath(id);
            stylesheets.add(path);

            if (!imports.has(path)) {
                recordImports(imports, path);
            }
        },
    },
});

const trackRefreshRegistrations = ({ registrations }: TrackedModules): Plugin => ({
    name: "gtkx:dev-refresh-registrations",
    transform(code, id) {
        if (code.includes(REFRESH_REG)) {
            registrations.add(id);
        } else {
            registrations.delete(id);
        }
    },
});

const createSession = (
    server: ViteDevServer,
    entryPath: string,
    logger: DevLogger,
    deps: DevRunnerDeps,
    tracked: TrackedModules,
    keepsApplicationOnError: boolean,
): DevSession => {
    const refreshTracker = createRefreshTracker(deps.performRefresh);
    const loader = createModuleLoader(server.environments.ssr);

    return {
        server,
        loader,
        moduleGraph: server.environments.ssr.moduleGraph,
        entryPath,
        deps: { ...deps, performRefresh: refreshTracker.performRefresh },
        controller: createShutdownController(server, loader, deps, logger),
        refreshTracker,
        failure: createFailureTracker((cause) => {
            announceFailure(server, cause, keepsApplicationOnError);
            deps.reportApplicationError(cause);
        }, refreshTracker.isRefreshing),
        pendingSaves: new Map(),
        unimported: new Set(),
        ...tracked,
        schemaFiles: new Set(projectSchemaFiles(server.config.root, tracked.importScan.getImports())),
        savedSchemas: new Set(),
        workerSources: new Map(),
        hasPendingCatalogChange: false,
        isParked: false,
        keepsApplicationOnError,
        storybook: undefined,
    };
};

const createDevRunner = (deps: DevRunnerDeps, options: DevRunnerOptions = {}): DevRunner => ({
    async run(entryPath: string): Promise<void> {
        const tracked: TrackedModules = {
            imports: new Map(),
            registrations: new Set(),
            requested: new Set(),
            stylesheets: new Set(),
            importScan: scanProjectImports(process.cwd()),
        };
        const logger = createDevLogger();
        const watching = Promise.withResolvers<void>();
        const server = await deps.createServer(
            createDevServerConfig(
                process.cwd(),
                deps.projectViteOptions,
                [
                    trackModuleImports(tracked),
                    trackStylesheets(tracked),
                    ...deps.plugins(entryPath),
                    trackRefreshRegistrations(tracked),
                ],
                logger.logger,
                createProjectWatch(process.cwd(), deps.deployOutDir, watching.resolve),
            ),
        );
        keepServer(server);
        keepLoadedModules(server, tracked.requested);
        const session = createSession(server, entryPath, logger, deps, tracked, options.storybookConfig !== undefined);
        deps.installShutdownHandlers(onShutdownSignal(session));

        deps.watchUncaughtErrors((cause) => {
            stopFailedApplication(session, cause);
        }, session.controller.isShuttingDown);

        deps.watchApplicationRuns();
        deps.watchApplicationShutdown(onApplicationShutdown(session));
        deps.watchApplicationRelaunch((args) => {
            void restartForRelaunch(session, args);
        });
        watchProjectFiles(session);
        void watching.promise.then(() => {
            reportMissedSaves(session);
        });
        await loadEntry(session, entryPath, options.storybookConfig);

        if (deps.hasStoreChanged()) {
            deps.log("Generated bindings changed while the application loaded.");
            await requestRestart(session);
        }

        await attachApplication(session);
        announceReady(session);
    },
});

export { type ApplicationState, createDevRunner, type DevRunnerDeps, STOPPED_FAILURE };
