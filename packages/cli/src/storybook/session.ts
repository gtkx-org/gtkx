import type { EnvironmentModuleGraph, EnvironmentModuleNode, ModuleNode, ViteDevServer } from "vite";
import type { WatchedChange } from "../dev/change-queue.js";
import { isRepeatedRegistration } from "../dev/type-registration.js";
import { type ModuleLoader, withExclusiveLoad } from "../internal/module-loads.js";
import {
    discoverStorybookFiles,
    isStorybookConfigCandidate,
    parseStorybookConfig,
    resolveStorybookConfigPath,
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
    server: ViteDevServer;
    loader: ModuleLoader;
    handle: StorybookHandle;
    configured: string | undefined;
    files: StorybookFiles;
    modules: Map<string, Promise<Record<string, unknown>>>;
    reloaded: Set<string>;
    hasFailedLoad: boolean;
    hooks: StorybookHooks;
};

type StorybookSessionOptions = Pick<StorybookState, "server" | "loader" | "configured" | "hooks">;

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
        await state.hooks.restartForRegistration(module, cause);
    }

    throw cause;
};

const loadModule = (state: StorybookState, path: string): Promise<Record<string, unknown>> =>
    state.modules.getOrInsertComputed(path, () =>
        state.loader.load(path).catch((cause: unknown) => restartForRepeatedRegistration(state, path, cause)),
    );

const pruneModules = (state: StorybookState): void => {
    const paths = new Set([
        state.files.configPath,
        state.files.previewPath,
        ...state.files.stories.map(({ id }) => id),
    ]);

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
    const config = parseStorybookConfig(configModule?.default ?? (configPath === undefined ? {} : undefined));
    state.files = discoverStorybookFiles(root, configPath, config);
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

const shouldReload = (state: StorybookState, change: WatchedChange): boolean => {
    const { path, event } = change;
    const { files, server } = state;
    const configuration = [files.configPath, files.previewPath].filter((entry): entry is string => entry !== undefined);
    const configurationPaths = new Set(configuration);

    if (
        event !== "change" ||
        configurationPaths.has(path) ||
        isStorybookConfigCandidate(server.config.root, path) ||
        hasDependency(state, path, configurationPaths)
    ) {
        return true;
    }

    const stories = new Set(files.stories.map(({ id }) => id));

    if (stories.has(path)) {
        return true;
    }

    const module = server.moduleGraph.getModuleById(path);

    return (
        hasDependency(state, path, stories) &&
        (module?.ssrModule === undefined ||
            module.ssrModule === null ||
            module.ssrTransformResult === null ||
            module.ssrError !== null ||
            !state.hooks.isRefreshBoundary(module.ssrModule))
    );
};

const createStorybookSession = (
    entry: Record<string, unknown>,
    { server, loader, configured, hooks }: StorybookSessionOptions,
): StorybookSession => {
    const state: StorybookState = {
        server,
        loader,
        handle: explorerHandle(entry),
        configured: configured === "" ? undefined : configured,
        files: { configPath: undefined, previewPath: undefined, stories: [], skippedMdx: [] },
        modules: new Map(),
        reloaded: new Set(),
        hasFailedLoad: false,
        hooks,
    };

    return {
        initialize: () => reload(state),
        handleChange: async (change) => {
            if (!shouldReload(state, change)) {
                return false;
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
