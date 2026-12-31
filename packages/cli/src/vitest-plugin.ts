/**
 * Vite plugin stack that runs a GTKX application's tests in Vitest.
 *
 * @packageDocumentation
 */
import type { PluginOption } from "vite";
import { createConfigLoader } from "@gtkx/config/internal";
import gtkxVitest, { type PluginOptions } from "@gtkx/vitest";
import { createProjectStaging } from "./internal/project-staging.js";
import { gtkxCompilerCoverage, ignoreCompilerNodes } from "./vite-plugins/compiler-coverage.js";
import { gtkxEnsureStore } from "./vite-plugins/ensure-store.js";
import { gtkxFontWorkerEnv } from "./vite-plugins/font-worker-env.js";
import { gtkxIconWorkerEnv } from "./vite-plugins/icon-worker-env.js";
import { gtkxVitePlugins } from "./vite-plugins/index.js";
import { gtkxProjectPlugins } from "./vite-plugins/project-plugins.js";
import { gtkxRendererLibraries } from "./vite-plugins/renderer-libraries.js";
import { gtkxSettingsWorkerEnv } from "./vite-plugins/settings-worker-env.js";
import { gtkxStartupResults } from "./vite-plugins/startup-results.js";
import { gtkxWorkerPreload } from "./vite-plugins/worker-preload.js";

/** Options accepted by the GTKX Vitest plugin of a project: those of `@gtkx/vitest`, and the project's directory. */
type ProjectPluginOptions = PluginOptions & {
    /**
     * Directory of the project's `gtkx.config.ts`. Set it to `import.meta.dirname` in a project that lists plugins in
     * `vite.plugins` and whose tests also run from another directory, such as the root of a workspace. Vitest fails to
     * start there without it.
     *
     * @defaultValue The working directory
     */
    root?: string | undefined;
};

const TEST_APPLICATION_ID = "org.gtkx.Test";

/**
 * Vite plugin stack for testing a GTKX application: the generated bindings the tests import,
 * the dependencies built on GTKX packages, the plugins the app is built with, including those in
 * `vite.plugins` of its `gtkx.config.ts`, the project's compiled GSettings schemas and its configured
 * application icon exposed to every test worker, a headless display per worker, and, in the Node workers
 * and forked child processes that tests start, `import.meta.env`, `virtual:gtkx-config`, the `?url`,
 * `?raw` and `?inline` imports, JSX, and the `.js` names of TypeScript sources.
 *
 * A package that is not an application, such as a component library, needs no `gtkx.config.ts`: without
 * one, or without an `applicationId` in it, the tests run as the application `org.gtkx.Test`.
 *
 * @returns The plugins to spread into a Vitest config.
 */
const gtkx = ({ root, ...options }: ProjectPluginOptions = {}): PluginOption[] => {
    const staging = createProjectStaging();
    const configOptions = { configFile: options.configFile, defaultApplicationId: TEST_APPLICATION_ID };
    const loadConfig = createConfigLoader(configOptions);

    return [
        gtkxStartupResults(),
        ...gtkxProjectPlugins(loadConfig, { root, configFile: options.configFile }),
        gtkxEnsureStore(configOptions, loadConfig),
        gtkxRendererLibraries(),
        ...gtkxVitePlugins({ loadConfig, localeDir: options.localeDir, staging }),
        gtkxSettingsWorkerEnv(staging.schemas, loadConfig),
        gtkxFontWorkerEnv(staging.fonts, loadConfig),
        gtkxIconWorkerEnv(loadConfig),
        gtkxWorkerPreload(loadConfig, options.localeDir),
        gtkxCompilerCoverage(loadConfig),
        gtkxVitest(options),
    ];
};

export default gtkx;
export { ignoreCompilerNodes, type ProjectPluginOptions };
