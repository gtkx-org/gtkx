import type { ConfigLoader } from "@gtkx/config";
import type { PluginOption, UserConfig } from "vite";
import { viteProjectRoot } from "@gtkx/config/internal";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type ProjectPluginsOptions = {
    root?: string | undefined;
    configFile?: string | undefined;
};

const rootMismatchError = (root: string, projectRoot: string): Error =>
    new Error(
        `The plugins in vite.plugins of ${projectRoot} are missing, because Vitest runs from ${root}. ` +
            "Pass the project's directory to the GTKX plugin in its Vitest configuration: gtkx({ root: import.meta.dirname }).",
    );

/** Vite collects its plugins before it resolves the project's root, so the project's own are read from `root` instead. */
const gtkxProjectPlugins = (
    loadConfig: ConfigLoader,
    { root = process.cwd(), configFile }: ProjectPluginsOptions,
): PluginOption[] => {
    const pluginsIn = async (directory: string): Promise<PluginOption[]> =>
        (await loadConfig.load(directory)).config.vite?.plugins ?? [];
    const plugins =
        configFile === undefined || existsSync(resolve(root, configFile)) ? pluginsIn(root) : Promise.resolve([]);

    return [
        plugins,
        {
            name: "gtkx:project-plugins",

            async config(config: UserConfig) {
                const projectRoot = resolve(viteProjectRoot(config));

                if (projectRoot === resolve(root)) {
                    return;
                }

                const lists = await Promise.all([plugins, pluginsIn(projectRoot)]);

                if (lists.some((list) => list.length > 0)) {
                    throw rootMismatchError(root, projectRoot);
                }
            },
        },
    ];
};

export { gtkxProjectPlugins };
