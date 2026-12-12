import gtkx from "@gtkx/vitest";
import { defineConfig, mergeConfig } from "vitest/config";
import { sourceResolveConfig } from "../../vitest.config.base.js";

const project = (name: string, include: string[], configFile?: string) =>
    mergeConfig(
        sourceResolveConfig,
        defineConfig({
            plugins: [gtkx({ configFile })],
            test: { name, include, fsModuleCache: true },
        }),
    );

export default defineConfig({
    test: {
        projects: [
            project("testing", ["tests/**/*.test.tsx"]),
            project(
                "testing-pointer-crossings",
                [
                    "tests/pointer-crossings.test.tsx",
                    "tests/motion-event-readers.test.tsx",
                    "tests/stale-pointer.test.tsx",
                ],
                "gtkx.pointer-crossings.config.ts",
            ),
            project(
                "testing-real-key-events",
                [
                    "tests/real-key-events.test.tsx",
                    "tests/keyboard.test.tsx",
                    "tests/user-event.test.tsx",
                    "tests/text-entry.test.tsx",
                    "tests/actionability.test.tsx",
                    "tests/scrolling.test.tsx",
                    "tests/fire-event.test.tsx",
                    "tests/clipboard.test.tsx",
                    "tests/render.test.tsx",
                    "tests/wrapper-collection.test.tsx",
                ],
                "gtkx.real-key-events.config.ts",
            ),
        ],
    },
});
