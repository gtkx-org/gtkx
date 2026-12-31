import type { EnvironmentModuleGraph, EnvironmentModuleNode, ModuleNode, ViteDevServer } from "vite";
import type { WatchedChange } from "../dev/change-queue.js";
import { isRepeatedRegistration } from "../dev/type-registration.js";
import { type ModuleLoader, withExclusiveLoad } from "../internal/module-loads.js";
import {
    discoverStorybookFiles,
    isStorybookConfigCandidate,
    isStoryFile,
    parseStorybookConfig,
    resolveStorybookConfigPath,
    type StorybookConfig,
    type StorybookFiles,
} from "./config.js";

type StorySource = { id: string; title: string; load: () => Promise<unknown> };

type StorybookHandle = {
    updateStories: (sources: StorySource[], preview?: unknown) => Promise<void>;
    reportStorybookError: (cause: unknown) => void;
};

type StorybookSession = {
    initialize: () => Promise<void>;
    handleChange: (change: WatchedChange) => Promise<boolean>;
};

type StorybookHooks = {
    log: (message: string) => void;
    isRefreshBoundary: (module: Record<string, unknown>) => boolean;
    restartForRegistration: (module: EnvironmentModuleNode, cause: unknown) => Promise<void>;
};

type StorybookState = {
    entryPath: string;
    server: ViteDevServer;
    loader: ModuleLoader;
    handle: StorybookHandle;
    configured: string | undefined;
    config: StorybookConfig;
    files: StorybookFiles;
    modules: Map<string, Promise<Record<string, unknown>>>;
    reloaded: Set<string>;
    hasFailedLoad: boolean;
    restart: Promise<void> | undefined;
    hooks: StorybookHooks;
};

type StorybookSessionOptions = Pick<StorybookState, "entryPath" | "server" | "loader" | "configured" | "hooks">;

const explorerHandle = (module: Record<string, unknown>): StorybookHandle => {
    if (typeof module.updateStories !== "function" || typeof module.reportStorybookError !== "function") {
        throw new TypeError("Storybook entry did not expose its development interface");
    }

    return module as StorybookHandle;
};

const invalidateWithImporters = (
    graph: EnvironmentModuleGraph,
    module: EnvironmentModuleNode,
    seen: Set<EnvironmentModuleNode>,
): void => {
    if (seen.has(module)) {
        return;
    }

    seen.add(module);
    graph.invalidateModule(module);

    for (const importer of module.importers) {
        invalidateWithImporters(graph, importer, seen);
    }
};

const invalidate = ({ environments }: ViteDevServer, path: string): void => {
    const { moduleGraph } = environments.ssr;
    const module = moduleGraph.getModuleById(path);

    if (module !== undefined) {
        invalidateWithImporters(moduleGraph, module, new Set());
    }
};

const restartForRepeatedRegistration = async (state: StorybookState, path: string, cause: unknown): Promise<never> => {
    const module = state.server.environments.ssr.moduleGraph.getModuleById(path);

    if (module !== undefined && state.reloaded.has(path) && isRepeatedRegistration(cause)) {
        state.restart ??= state.hooks.restartForRegistration(module, cause);
        await state.restart;
    }

    throw cause;
};

const loadModule = (state: StorybookState, path: string): Promise<Record<string, unknown>> =>
    state.modules.getOrInsertComputed(path, () =>
        state.loader.load(path).catch((cause: unknown) => restartForRepeatedRegistration(state, path, cause)),
    );

const getConfigurationPaths = ({ files }: StorybookState): Set<string> =>
    new Set([files.configPath, files.previewPath].filter((path): path is string => path !== undefined));

const getStoryPaths = ({ files }: StorybookState): Set<string> => new Set(files.stories.map(({ id }) => id));

const pruneModules = (state: StorybookState): void => {
    const paths = getConfigurationPaths(state).union(getStoryPaths(state));

    for (const path of state.modules.keys()) {
        if (!paths.has(path)) {
            state.modules.delete(path);
        }
    }
};

const loadFiles = async (state: StorybookState): Promise<void> => {
    const { server } = state;
    const root = server.config.root;
    const configPath = resolveStorybookConfigPath(root, state.configured);
    const configModule = configPath === undefined ? undefined : await loadModule(state, configPath);
    state.config = parseStorybookConfig(configModule?.default ?? (configPath === undefined ? {} : undefined));
    state.files = discoverStorybookFiles(root, configPath, state.config);
    pruneModules(state);

    const previewModule =
        state.files.previewPath === undefined ? undefined : await loadModule(state, state.files.previewPath);

    const preview = previewModule?.default;

    if (previewModule !== undefined && (typeof preview !== "object" || preview === null || Array.isArray(preview))) {
        throw new TypeError("Storybook preview must export an object");
    }

    await state.handle.updateStories(
        state.files.stories.map(({ id, title }) => ({
            id,
            title,
            load: () => loadModule(state, id),
        })),
        preview,
    );
};

const invalidateFailedLoad = (state: StorybookState): void => {
    if (!state.hasFailedLoad) {
        return;
    }

    const { moduleGraph } = state.server.environments.ssr;

    for (const module of moduleGraph.idToModuleMap.values()) {
        if (module.ssrError !== null) {
            moduleGraph.invalidateModule(module);
        }
    }

    for (const path of state.modules.keys()) {
        invalidate(state.server, path);
    }

    state.modules.clear();
};

const invalidateChangedModules = (state: StorybookState, changedPath: string): void => {
    const paths = state.modules
        .keys()
        .filter((path) => path === changedPath || hasDependency(state, changedPath, new Set([path])))
        .toArray();

    invalidate(state.server, changedPath);

    for (const path of paths) {
        state.modules.delete(path);
        state.reloaded.add(path);
        invalidate(state.server, path);
    }
};

const reload = async (state: StorybookState, changedPath?: string): Promise<void> => {
    state.restart = undefined;

    try {
        await withExclusiveLoad(state.loader, async () => {
            if (changedPath !== undefined) {
                invalidateChangedModules(state, changedPath);
            }

            invalidateFailedLoad(state);
            await loadFiles(state);
        });

        state.hasFailedLoad = false;
    } catch (error) {
        state.hasFailedLoad = true;
        state.handle.reportStorybookError(error);
    }
};

const hasImporter = (module: ModuleNode, targets: Set<string>, seen: Set<ModuleNode>): boolean => {
    if (seen.has(module)) {
        return false;
    }

    seen.add(module);

    if (module.id !== null && targets.has(module.id)) {
        return true;
    }

    return [...module.importers].some((importer) => hasImporter(importer, targets, seen));
};

const hasDependency = (state: StorybookState, path: string, targets: Set<string>): boolean => {
    const module = state.server.moduleGraph.getModuleById(path);

    return module !== undefined && hasImporter(module, targets, new Set());
};

const isAbandoned = (state: StorybookState, path: string): boolean =>
    state.server.moduleGraph.getModuleById(path) !== undefined &&
    !hasDependency(state, path, getConfigurationPaths(state).union(getStoryPaths(state)).add(state.entryPath));

const shouldReload = (state: StorybookState, change: WatchedChange): boolean => {
    const { path, event } = change;
    const { server } = state;
    const configurationPaths = getConfigurationPaths(state);
    const stories = getStoryPaths(state);

    if (
        configurationPaths.has(path) ||
        stories.has(path) ||
        isStorybookConfigCandidate(server.config.root, path) ||
        hasDependency(state, path, configurationPaths)
    ) {
        return true;
    }

    if (event === "add" && (state.hasFailedLoad || isStoryFile(server.config.root, state.config, path))) {
        return true;
    }

    const module = server.moduleGraph.getModuleById(path);

    return (
        hasDependency(state, path, stories) &&
        (event !== "change" ||
            module?.ssrModule === undefined ||
            module.ssrModule === null ||
            module.ssrTransformResult === null ||
            module.ssrError !== null ||
            !state.hooks.isRefreshBoundary(module.ssrModule))
    );
};

const createStorybookSession = (
    entry: Record<string, unknown>,
    { entryPath, server, loader, configured, hooks }: StorybookSessionOptions,
): StorybookSession => {
    const state: StorybookState = {
        entryPath,
        server,
        loader,
        handle: explorerHandle(entry),
        configured: configured === "" ? undefined : configured,
        config: { stories: [], exclude: [], preview: undefined },
        files: { configPath: undefined, previewPath: undefined, stories: [], skippedMdx: [] },
        modules: new Map(),
        reloaded: new Set(),
        hasFailedLoad: false,
        restart: undefined,
        hooks,
    };

    return {
        initialize: () => reload(state),
        handleChange: async (change) => {
            if (!shouldReload(state, change)) {
                const isIgnored = isAbandoned(state, change.path);

                if (isIgnored) {
                    invalidate(state.server, change.path);
                }

                return isIgnored;
            }

            if (change.event === "change") {
                state.hooks.log(`File changed: ${change.path}`);
            }

            await reload(state, change.path);

            if (change.event === "change" && !state.hasFailedLoad) {
                state.hooks.log("Stories reloaded");
            }

            return true;
        },
    };
};

export { createStorybookSession, type StorybookSession };
