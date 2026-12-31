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
            project("components", ["tests/**/*.test.tsx"]),
            project("components-toast-show-errors", ["tests/toast.test.tsx"], "gtkx.toast-show-errors.config.ts"),
            project(
                "components-controlled-restore",
                [
                    "tests/selection-defaults.test.tsx",
                    "tests/selection-handlers.test.tsx",
                    "tests/list-arrow-keys.test.tsx",
                ],
                "gtkx.controlled-restore.config.ts",
            ),
            project(
                "components-real-key-events",
                ["tests/cell-keys.test.tsx", "tests/header-menu.test.tsx", "tests/row-menu.test.tsx"],
                "gtkx.real-key-events.config.ts",
            ),
            project(
                "components-focusable-column-headers",
                ["tests/header-keys.test.tsx", "tests/header-menu.test.tsx"],
                "gtkx.focusable-column-headers.config.ts",
            ),
            project(
                "components-kept-expanded-ids",
                ["tests/tree-rows.test.tsx", "tests/list-view-tree.test.tsx"],
                "gtkx.kept-expanded-ids.config.ts",
            ),
        ],
    },
});
