import type { ConfigLoader } from "@gtkx/config";
import type { UserConfig } from "vite";
import type { Plugin } from "vitest/config";
import { viteProjectRoot } from "@gtkx/config/internal";
import { createRetainedStagingDir } from "../internal/staging-dir.js";
import { writeWorkerConfig } from "../internal/worker-config.js";
import { writeWorkerEnv } from "../internal/worker-env.js";
import { workerPreloadArgs } from "../internal/worker-preload-args.js";

function gtkxWorkerPreload(loadConfig: ConfigLoader, localeDir: string | null | undefined): Plugin {
    const staging = createRetainedStagingDir("workers");

    return {
        name: "gtkx:worker-preload",

        async config(config: UserConfig) {
            const workerDir = staging.retain();
            await writeWorkerConfig(workerDir, viteProjectRoot(config), loadConfig, { localeDir });

            return { test: { execArgv: workerPreloadArgs(workerDir) } };
        },

        configResolved({ env }) {
            writeWorkerEnv(staging.retain(), env);
        },
    };
}

export { gtkxWorkerPreload };
