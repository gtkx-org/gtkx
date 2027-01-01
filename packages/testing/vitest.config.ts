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
                    "tests/drags.test.tsx",
                    "tests/library-drags.test.tsx",
                    "tests/library-gestures.test.tsx",
                    "tests/menu-items.test.tsx",
                    "tests/pointer-crossings.test.tsx",
                    "tests/motion-event-readers.test.tsx",
                    "tests/stale-pointer.test.tsx",
                    "tests/tooltip.test.tsx",
                    "tests/touch.test.tsx",
                ],
                "gtkx.pointer-crossings.config.ts",
            ),
            project(
                "testing-real-key-events",
                [
                    "tests/real-key-events.test.tsx",
                    "tests/act-scope.test.tsx",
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
            project(
                "testing-missed-press-errors",
                [
                    "tests/missed-presses.test.tsx",
                    "tests/actionability.test.tsx",
                    "tests/library-gestures.test.tsx",
                    "tests/menu-items.test.tsx",
                    "tests/pointer-presses.test.tsx",
                    "tests/touch.test.tsx",
                    "tests/user-event.test.tsx",
                ],
                "gtkx.missed-press-errors.config.ts",
            ),
            project(
                "testing-window-activation",
                [
                    "tests/window-activation.test.tsx",
                    "tests/actionability.test.tsx",
                    "tests/drags.test.tsx",
                    "tests/keyboard.test.tsx",
                    "tests/render-windows.test.tsx",
                    "tests/user-event.test.tsx",
                ],
                "gtkx.window-activation.config.ts",
            ),
            project("testing-closed-window-errors", ["tests/async.test.tsx"], "gtkx.closed-window-errors.config.ts"),
            project(
                "testing-spoken-names",
                [
                    "tests/queries.test.tsx",
                    "tests/matchers.test.tsx",
                    "tests/role-helpers.test.tsx",
                    "tests/query-mapping.test.tsx",
                    "tests/text-queries.test.tsx",
                    "tests/accessible-objects.test.tsx",
                    "tests/application-queries.test.tsx",
                ],
                "gtkx.spoken-names.config.ts",
            ),
            mergeConfig(
                project("testing-gl-renderer", ["tests/screenshot.test.tsx"]),
                defineConfig({ test: { env: { GSK_RENDERER: "gl" } } }),
            ),
            project("testing-tree-attributes", ["tests/pretty-widget.test.tsx"], "gtkx.tree-attributes.config.ts"),
        ],
    },
});
