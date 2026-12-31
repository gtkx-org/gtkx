import type { ConfigLoader, LoadedConfig } from "@gtkx/config";
import { ensureStoreLinks } from "@gtkx/codegen/internal";
import { createConfigLoader, LIBRARY_APPLICATION_ID } from "@gtkx/config/internal";
import { error } from "@gtkx/utils";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { StagedFonts } from "../internal/font-staging.js";
import { exitOnSignal } from "../internal/exit-on-signal.js";
import { createProjectStaging, type ProjectStaging } from "../internal/project-staging.js";
import { projectViteOptions } from "../internal/project-vite-options.js";
import { storeGeneration, storeLinkDirs } from "../internal/store-generation.js";
import { writeWorkerConfig } from "../internal/worker-config.js";
import { workerSourcesPath } from "../internal/worker-files.js";
import { storybookApplicationId } from "../storybook/entry.js";
import { prepareExplorerIconDir } from "../storybook/icon-dir.js";
import { announceDevRunnerFailed, type DevRunnerBootstrap, receiveDevRunnerBootstrap } from "./bootstrap.js";
import { connectDevTools } from "./devtools.js";
import { prepareDevFontDir } from "./font-dir.js";
import { prepareDevIconDir } from "./icon-dir.js";
import { createLoadedCatalogs, type LoadedCatalogs } from "./loaded-catalogs.js";
import { prepareDevLocaleDir } from "./locale-dir.js";
import { ignoreOutputErrors } from "./output-errors.js";
import { createDevRunner, STOPPED_FAILURE } from "./runner.js";
import { prepareDevSchemaDir } from "./schema-dir.js";

type StagedFiles = { localeDir: string | null; fonts: StagedFonts };

const createDevConfigLoader = (configFile: string, isStorybook: boolean): ConfigLoader =>
    createConfigLoader({
        mode: "development",
        configFile,
        shouldWarnGraduatedFuture: false,
        defaultApplicationId: isStorybook ? LIBRARY_APPLICATION_ID : undefined,
    });

const trackStoreChanges = (root: string): (() => boolean) => {
    ensureStoreLinks(root);
    const linkDirs = storeLinkDirs(root);
    const generation = storeGeneration(linkDirs);

    return () => storeGeneration(linkDirs) !== generation;
};

const stageProjectFiles = async (
    { config, root, translationDomain }: LoadedConfig,
    staging: ProjectStaging,
    loadedCatalogs: LoadedCatalogs,
    isStorybook: boolean,
): Promise<StagedFiles> => {
    const localeDir = await prepareDevLocaleDir(root, translationDomain, loadedCatalogs);
    prepareDevSchemaDir(root, staging.schemas);
    prepareDevIconDir(root, config.applicationId, config.applicationIcon);

    if (isStorybook) {
        prepareExplorerIconDir(root, config);
    }

    return { localeDir, fonts: prepareDevFontDir(root, staging.fonts) };
};

const importRunnerDeps = async (isHeadless: boolean | undefined): Promise<typeof import("./runner-deps.js")> => {
    if (isHeadless) {
        const { keepSettingsForSession } = await import("./session-settings.js");
        keepSettingsForSession();
    }

    return import("./runner-deps.js");
};

const startRunner = async (
    {
        entryPath: entryArg,
        configFile,
        workerDir,
        storybookConfig,
        mcpSocketPath,
        headless,
        devtools,
    }: DevRunnerBootstrap,
    startupSignals: Disposable,
): Promise<void> => {
    const startedAt = Date.now();
    const cwd = process.cwd();
    const isStorybook = storybookConfig !== undefined;
    const loadConfig = createDevConfigLoader(configFile, isStorybook);
    const loaded = await loadConfig.load(cwd);
    const { config, root, translationDomain } = loaded;
    const applicationId = isStorybook ? storybookApplicationId(config.applicationId) : config.applicationId;
    const staging = createProjectStaging();
    const loadedCatalogs = createLoadedCatalogs();
    const staged = await stageProjectFiles(loaded, staging, loadedCatalogs, isStorybook);
    await writeWorkerConfig(workerDir, root, loadConfig, { localeDir: staged.localeDir, applicationId });
    writeFileSync(workerSourcesPath(workerDir), "");
    const entryPath = resolve(cwd, entryArg);
    const hasStoreChanged = trackStoreChanges(root);

    if (devtools) {
        connectDevTools();
    }

    const { defaultDevRunnerDeps } = await importRunnerDeps(headless);

    const runner = createDevRunner(
        defaultDevRunnerDeps(configFile, config.deploy?.outDir, {
            translationDomain,
            applicationId,
            loadConfig,
            projectViteOptions: projectViteOptions(config),
            mcpSocketPath,
            headless,
            staging,
            ...staged,
            workerDir,
            startupSignals,
            startedAt,
            loadedCatalogs,
            hasStoreChanged,
        }),
        { storybookConfig },
    );

    await runner.run(entryPath);
};

const main = async (): Promise<void> => {
    ignoreOutputErrors();

    if (process.channel) {
        process.once("disconnect", () => {
            process.exit(0);
        });
    }

    const startupSignals = exitOnSignal();
    const bootstrap = await receiveDevRunnerBootstrap();

    try {
        await startRunner(bootstrap, startupSignals);
    } catch (cause) {
        error(STOPPED_FAILURE, cause);
        announceDevRunnerFailed();
        process.exit(1);
    }
};

export { main };
