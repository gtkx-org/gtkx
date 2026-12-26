import { resolveGlitterArgs } from "@gtkx/config/internal";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../../gtkx.config.base.js";
import { sourceResolveConfig } from "../../vitest.config.base.js";

export default mergeConfig(
    sourceResolveConfig,
    defineConfig({
        test: {
            name: "runtime",
            pool: "forks",
            fsModuleCache: true,
            setupFiles: ["./tests/setup.ts"],
            execArgv: ["--expose-gc", ...(await resolveGlitterArgs(base, import.meta.dirname))],
            testTimeout: 30_000,
        },
    }),
);
