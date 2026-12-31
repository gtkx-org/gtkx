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
                execArgv: ["--expose-gc"],
            },
        }),
    );

export default defineConfig({
    test: {
        projects: [
            project("navigation", ["tests/**/*.test.tsx"]),
            project(
                "navigation-kept-split-view-content",
                ["tests/split-view-*.test.tsx"],
                "gtkx.kept-split-view-content.config.ts",
            ),
            project(
                "navigation-drawer-toggle-button",
                ["tests/drawer-*.test.tsx"],
                "gtkx.drawer-toggle-button.config.ts",
            ),
        ],
    },
});
