import type { UserConfig } from "vite";
import type { Plugin } from "vitest/config";
import type { ConfigLoader } from "@gtkx/config";
import { viteProjectRoot } from "@gtkx/config/internal";
import { createRetainedStagingDir } from "../internal/staging-dir.js";
import { writeWorkerConfig } from "../internal/worker-config.js";
import { workerPreloadArgs } from "../internal/worker-preload-args.js";

function gtkxWorkerPreload(loadConfig: ConfigLoader, localeDir: string | null | undefined): Plugin {
    return {
        name: "gtkx:worker-preload",

        async config(config: UserConfig) {
            const workerDir = createRetainedStagingDir("workers").retain();
            await writeWorkerConfig(workerDir, viteProjectRoot(config), loadConfig, localeDir);

            return { test: { execArgv: workerPreloadArgs(workerDir) } };
        },
    };
}

export { gtkxWorkerPreload };
