import { checkBindingSettings } from "@gtkx/codegen/internal";
import { type Config, loadConfig, type LoadConfigOptions, type LoadedConfig } from "@gtkx/config";
import { configCandidatePaths, configDependenciesFor, LIBRARY_APPLICATION_ID } from "@gtkx/config/internal";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type CodegenContext = {
    root: string;
    config: Config;
    configFile: string;
    configDependencies: string[];
    isApplication: boolean;
    translationDomain: string;
};

/**
 * Checks a configuration file selected with `--config` or `configFile` against the project's default one.
 *
 * @throws If both files generate bindings and the selected one changes those the default one describes.
 */
const checkDefaultConfig = async (root: string, selected: LoadedConfig, options: LoadConfigOptions): Promise<void> => {
    const defaultConfigFile = configCandidatePaths(resolve(root)).find(existsSync);

    if (
        selected.config.codegen === false ||
        defaultConfigFile === undefined ||
        defaultConfigFile === selected.configFile
    ) {
        return;
    }

    const defaults = await loadConfig(root, {
        ...options,
        configFile: undefined,
        defaultApplicationId: LIBRARY_APPLICATION_ID,
    });

    if (defaults.config.codegen !== false) {
        checkBindingSettings(root, selected, defaults);
    }
};

const resolveCodegenContext = async (cwd: string, options: LoadConfigOptions = {}): Promise<CodegenContext> => {
    const loaded = await loadConfig(cwd, options);
    await checkDefaultConfig(cwd, loaded, options);
    const { config, configFile, isApplication, translationDomain } = loaded;

    return {
        root: cwd,
        config,
        configFile,
        configDependencies: configDependenciesFor(loaded),
        isApplication,
        translationDomain,
    };
};

export { checkDefaultConfig, resolveCodegenContext, type CodegenContext };
