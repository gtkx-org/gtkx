import gtkx from "@gtkx/cli/vitest-plugin";
import { defineConfig, mergeConfig } from "vitest/config";
import { sourceResolveConfig } from "../../vitest.config.base.js";

const CONTROLLED_RESTORE_TESTS = [
    "tests/react/button-groups.test.tsx",
    "tests/react/controlled-restore.test.tsx",
    "tests/react/controlled-rows.test.tsx",
    "tests/react/controlled-visible.test.tsx",
    "tests/react/controlled-warnings.test.tsx",
    "tests/react/default-props.test.tsx",
    "tests/react/dependent-props.test.tsx",
    "tests/react/parent-owned.test.tsx",
    "tests/react/prop-resets.test.tsx",
];

const COLLECT_WRAPPERS_TESTS = [
    "tests/react/created-owners.test.tsx",
    "tests/react/layout-slots.test.tsx",
    "tests/react/sidebar-rows.test.tsx",
    "tests/react/tab-lifecycle.test.tsx",
    "tests/react/wrapper-collection.test.tsx",
];

const PAGE_CONTAINERS_TESTS = [
    "tests/react/hidden-boundaries.test.tsx",
    "tests/react/page-containers.test.tsx",
    "tests/react/page-tabs.test.tsx",
    "tests/react/shown-page.test.tsx",
];

const BEHAVIORS_MODULE_TEST = "tests/react/behaviors-module.test.tsx";
const CONFIGURED_CONTROLLED_PROPS_TEST = "tests/react/configured-controlled-props.test.tsx";
const DBUS_TEST = "tests/react/dbus.test.tsx";
const DISPLAY_OBJECTS_TEST = "tests/react/display-objects.test.tsx";
const HANDLER_REMOVALS_TEST = "tests/react/handler-removals.test.tsx";
const INVALID_TEXT_TEST = "tests/react/invalid-text.test.tsx";
const MISPLACED_ELEMENTS_TEST = "tests/react/misplaced-elements.test.tsx";
const KEY_CONTROLLER_INPUT_METHOD_TEST = "tests/react/key-controller-input-method.test.tsx";
const POPOVER_LAYOUT_MANAGER_TEST = "tests/react/popover-layout-manager.test.tsx";
const PROVIDED_OBJECTS_TEST = "tests/react/provided-objects.test.tsx";
const VIM_INPUT_METHOD_TEST = "tests/react/vim-input-method.test.tsx";

const project = (name: string, include: string[], configFile?: string, exclude: string[] = []) =>
    mergeConfig(
        sourceResolveConfig,
        defineConfig({
            plugins: [...gtkx({ configFile })],
            test: {
                name,
                include,
                exclude,
                setupFiles: ["./tests/setup.ts"],
                execArgv: ["--expose-gc"],
            },
        }),
    );

export default defineConfig({
    test: {
        projects: [
            project("react-e2e", ["tests/react/**/*.test.tsx"], undefined, [
                BEHAVIORS_MODULE_TEST,
                CONFIGURED_CONTROLLED_PROPS_TEST,
                VIM_INPUT_METHOD_TEST,
            ]),
            project(
                "react-e2e-controlled-restore",
                [...CONTROLLED_RESTORE_TESTS, HANDLER_REMOVALS_TEST],
                "gtkx.controlled-restore.config.ts",
            ),
            project(
                "react-e2e-controlled-props",
                [CONFIGURED_CONTROLLED_PROPS_TEST],
                "gtkx.controlled-props.config.ts",
            ),
            project(
                "react-e2e-setting-write-errors",
                ["tests/react/settings.test.tsx"],
                "gtkx.setting-write-errors.config.ts",
            ),
            project("react-e2e-invalid-text-errors", [INVALID_TEXT_TEST], "gtkx.invalid-text-errors.config.ts"),
            project("react-e2e-collect-wrappers", COLLECT_WRAPPERS_TESTS, "gtkx.collect-wrappers.config.ts"),
            project(
                "react-e2e-style-manager-element-errors",
                [DISPLAY_OBJECTS_TEST],
                "gtkx.style-manager-element-errors.config.ts",
            ),
            project(
                "react-e2e-child-placement-errors",
                [MISPLACED_ELEMENTS_TEST],
                "gtkx.child-placement-errors.config.ts",
            ),
            project("react-e2e-page-containers", PAGE_CONTAINERS_TESTS, "gtkx.page-containers.config.ts"),
            project("react-e2e-closed-reply-descriptors", [DBUS_TEST], "gtkx.closed-reply-descriptors.config.ts"),
            project(
                "react-e2e-provided-object-errors",
                [PROVIDED_OBJECTS_TEST],
                "gtkx.provided-object-errors.config.ts",
            ),
            project("react-e2e-exact-prop-types", [POPOVER_LAYOUT_MANAGER_TEST], "gtkx.exact-prop-types.config.ts"),
            project(
                "react-e2e-real-key-events",
                [HANDLER_REMOVALS_TEST, KEY_CONTROLLER_INPUT_METHOD_TEST, VIM_INPUT_METHOD_TEST],
                "gtkx.real-key-events.config.ts",
            ),
            project("react-e2e-behaviors-module", [BEHAVIORS_MODULE_TEST], "gtkx.behaviors-module.config.ts"),
        ],
    },
});
