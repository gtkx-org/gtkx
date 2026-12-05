import gtkx from "@gtkx/cli/vitest-plugin";
import { defineConfig, mergeConfig } from "vitest/config";
import { sourceResolveConfig } from "../../vitest.config.base.js";

const CONTROLLED_RESTORE_TESTS = [
    "tests/react/controlled-restore.test.tsx",
    "tests/react/controlled-rows.test.tsx",
    "tests/react/controlled-visible.test.tsx",
    "tests/react/controlled-warnings.test.tsx",
    "tests/react/default-props.test.tsx",
    "tests/react/dependent-props.test.tsx",
    "tests/react/parent-owned.test.tsx",
];

const project = (name: string, include: string[], configFile?: string) =>
    mergeConfig(
        sourceResolveConfig,
        defineConfig({
            plugins: [...gtkx({ configFile })],
            test: {
                name,
                include,
                setupFiles: ["./tests/setup.ts"],
                execArgv: ["--expose-gc"],
            },
        }),
    );

export default defineConfig({
    test: {
        projects: [
            project("react-e2e", ["tests/react/**/*.test.tsx"]),
            project("react-e2e-controlled-restore", CONTROLLED_RESTORE_TESTS, "gtkx.controlled-restore.config.ts"),
            project(
                "react-e2e-setting-write-errors",
                ["tests/react/settings.test.tsx"],
                "gtkx.setting-write-errors.config.ts",
            ),
        ],
    },
});
