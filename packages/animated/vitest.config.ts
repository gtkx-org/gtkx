import gtkx from "@gtkx/vitest";
import { defineConfig, mergeConfig } from "vitest/config";
import { sourceResolveConfig } from "../../vitest.config.base.js";

const project = (name: string, include: string[], configFile?: string) =>
    mergeConfig(
        sourceResolveConfig,
        defineConfig({
            plugins: [gtkx({ configFile })],
            test: {
                name,
                include,
                fsModuleCache: true,
            },
        }),
    );

export default defineConfig({
    test: {
        projects: [
            project("animated", ["tests/**/*.test.tsx"]),
            project(
                "animated-controlled-restore",
                ["tests/declared-values.test.tsx"],
                "gtkx.controlled-restore.config.ts",
            ),
        ],
    },
});
