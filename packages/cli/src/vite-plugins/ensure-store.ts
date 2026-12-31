import type { ConfigLoader, LoadConfigOptions, LoadedConfig } from "@gtkx/config";
import type { Plugin, UserConfig } from "vite";
import { configDependenciesFor, viteProjectRoot } from "@gtkx/config/internal";
import { existsSync, readFileSync } from "node:fs";
import { ensureGenerated } from "../codegen/run-codegen.js";
import { startupResult } from "../internal/startup-results.js";
import { storeGeneration, storeLinkDirs } from "../internal/store-generation.js";

const TEST_MODE = "test";

const configKeyFor = (loaded: LoadedConfig): string => {
    const sources = configDependenciesFor(loaded).filter(existsSync);

    return JSON.stringify({ ...loaded.config, vite: sources.map((path) => readFileSync(path, "utf8")) });
};

const gtkxEnsureStore = (
    options: Pick<LoadConfigOptions, "configFile" | "defaultApplicationId">,
    loadConfig: ConfigLoader,
): Plugin => {
    const state = { configKey: "" };

    return {
        name: "gtkx:ensure-store",

        async config(config: UserConfig) {
            const root = viteProjectRoot(config);

            await startupResult("codegen", JSON.stringify([root, options.configFile]), () =>
                ensureGenerated(root, {
                    ...options,
                    shouldAnnounce: true,
                    shouldUpdateCatalogs: false,
                    mode: TEST_MODE,
                }),
            );

            state.configKey = configKeyFor(await loadConfig.load(root));
        },

        configureVitest({ project, defineCacheKeyGenerator }) {
            const linkDirs = storeLinkDirs(project.config.root);
            defineCacheKeyGenerator(() => `${storeGeneration(linkDirs)}\n${state.configKey}`);
        },
    };
};

export { gtkxEnsureStore };
