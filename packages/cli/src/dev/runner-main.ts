import { ensureStoreLinks } from "@gtkx/codegen/internal";
import { createConfigLoader, LIBRARY_APPLICATION_ID } from "@gtkx/config/internal";
import { error } from "@gtkx/utils";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { exitOnSignal } from "../internal/exit-on-signal.js";
import { createProjectStaging } from "../internal/project-staging.js";
import { projectViteOptions } from "../internal/project-vite-options.js";
import { storeGeneration, storeLinkDirs } from "../internal/store-generation.js";
import { writeWorkerConfig } from "../internal/worker-config.js";
import { workerSourcesPath } from "../internal/worker-files.js";
import { storybookApplicationId } from "../storybook/entry.js";
import { prepareExplorerIconDir } from "../storybook/icon-dir.js";
import { announceDevRunnerFailed, receiveDevRunnerBootstrap } from "./bootstrap.js";
import { connectDevTools } from "./devtools.js";
import { prepareDevFontDir } from "./font-dir.js";
import { prepareDevIconDir } from "./icon-dir.js";
import { prepareDevLocaleDir } from "./locale-dir.js";
import { createDevRunner, STOPPED_FAILURE } from "./runner.js";
import { prepareDevSchemaDir } from "./schema-dir.js";

const openLibraries = async (): Promise<void> => {
    try {
        await import("@gtkx/gi/gio");
    } catch (cause) {
        error(STOPPED_FAILURE, cause);
        announceDevRunnerFailed();
        process.exit(1);
    }
};

const main = async (): Promise<void> => {
    if (process.channel) {
        process.once("disconnect", () => {
            process.exit(0);
        });
    }

    const startupSignals = exitOnSignal();
    const cwd = process.cwd();
    const {
        entryPath: entryArg,
        configFile,
        workerDir,
        storybookConfig,
        mcpSocketPath,
        headless,
        devtools,
    } = await receiveDevRunnerBootstrap();
    const loadConfig = createConfigLoader({
        mode: "development",
        configFile,
        shouldWarnGraduatedFuture: false,
        defaultApplicationId: storybookConfig === undefined ? undefined : LIBRARY_APPLICATION_ID,
    });
    const { config, root, translationDomain } = await loadConfig.load(cwd);
    const applicationId =
        storybookConfig === undefined ? config.applicationId : storybookApplicationId(config.applicationId);
    const staging = createProjectStaging();
    const localeDir = await prepareDevLocaleDir(root, translationDomain);
    prepareDevSchemaDir(root, staging.schemas);
    prepareDevIconDir(root, config.applicationId, config.applicationIcon);

    if (storybookConfig !== undefined) {
        prepareExplorerIconDir(root, config);
    }

    prepareDevFontDir(root, staging.fonts);
    await writeWorkerConfig(workerDir, root, loadConfig, localeDir, applicationId);
    writeFileSync(workerSourcesPath(workerDir), "");
    const entryPath = resolve(cwd, entryArg);
    ensureStoreLinks(root);
    const linkDirs = storeLinkDirs(root);
    const generation = storeGeneration(linkDirs);

    if (devtools) {
        await connectDevTools();
    }

    await openLibraries();
    const { defaultDevRunnerDeps } = await import("./runner-deps.js");
    const runner = createDevRunner(
        defaultDevRunnerDeps(configFile, config.deploy?.outDir, {
            translationDomain,
            applicationId,
            loadConfig,
            projectViteOptions: projectViteOptions(config),
            mcpSocketPath,
            headless,
            staging,
            localeDir,
            workerDir,
            startupSignals,
            hasStoreChanged: () => storeGeneration(linkDirs) !== generation,
        }),
        { storybookConfig },
    );
    await runner.run(entryPath);
};

export { main };
