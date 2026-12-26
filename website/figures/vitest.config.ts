import gtkx from "@gtkx/cli/vitest-plugin";
import { join } from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import { bindingsCacheKey, sourceResolveConfig } from "../../vitest.config.base.js";

const tutorialBindings = join(import.meta.dirname, "..", "..", "build", "tutorial-bindings", "node_modules", "@gtkx");

export default mergeConfig(
    sourceResolveConfig,
    defineConfig({
        plugins: [gtkx(), bindingsCacheKey(join(tutorialBindings, "gi"))],
        resolve: { alias: [{ find: /^@gtkx\/(gi|jsx)\//, replacement: join(tutorialBindings, "$1/") }] },
        test: {
            name: "website-figures",
            include: ["capture.test.tsx"],
            setupFiles: ["./setup.ts"],
            env: {
                LANG: "C.UTF-8",
                LANGUAGE: "en",
                LC_ALL: "C.UTF-8",
            },
        },
    }),
);
