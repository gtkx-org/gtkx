import { findBindingDifference } from "@gtkx/codegen/internal";
import { type Config, loadConfig, type LoadConfigOptions, type LoadedConfig } from "@gtkx/config";
import { configCandidatePaths, configDependenciesFor, LIBRARY_APPLICATION_ID } from "@gtkx/config/internal";
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";

type CodegenContext = {
    root: string;
    config: Config;
    configFile: string;
    configDependencies: string[];
    isApplication: boolean;
    translationDomain: string;
};

const bindingsError = (problem: string, remedy: string): Error =>
    new Error(
        `${problem}. A project has one set of generated bindings, which tsc and the editor also read, so its bindings ` +
            `settings must be the same in every configuration file and mode. ${remedy}.`,
    );

/**
 * Checks that a loaded configuration generates the bindings of the project's default configuration file without a mode,
 * which `tsc` and the editor read.
 *
 * @throws If a mode, or a configuration file selected with `--config` or `configFile`, changes a bindings setting.
 */
const checkBindingSettings = async (root: string, loaded: LoadedConfig, options: LoadConfigOptions): Promise<void> => {
    if (loaded.config.codegen === false) {
        return;
    }

    const loadBase = async (configFile: string | undefined): Promise<Config> => {
        const { config } = await loadConfig(root, {
            configFile,
            mode: "",
            defaultApplicationId: LIBRARY_APPLICATION_ID,
            shouldWarnGraduatedFuture: false,
        });

        return config;
    };
    const file = relative(root, loaded.configFile);
    const mode = options.mode ?? process.env.NODE_ENV ?? "";
    const base = mode === "" ? loaded.config : await loadBase(options.configFile);
    const changedByMode = findBindingDifference(root, loaded.config, base);

    if (changedByMode !== undefined) {
        throw bindingsError(
            `${file} cannot be used in ${mode} mode: its \`$${mode}\` block, or a value that depends on the mode, ` +
                `changes \`${changedByMode}\``,
            `Set \`${changedByMode}\` for all modes`,
        );
    }

    const defaultConfigFile = configCandidatePaths(resolve(root)).find(existsSync);

    if (defaultConfigFile === undefined || defaultConfigFile === loaded.configFile) {
        return;
    }

    const defaults = await loadBase(undefined);

    if (defaults.codegen === false) {
        return;
    }

    const changedByFile = findBindingDifference(root, base, defaults);

    if (changedByFile !== undefined) {
        const defaultFile = relative(root, defaultConfigFile);

        throw bindingsError(
            `${file} cannot be used: its \`${changedByFile}\` differs from that of ${defaultFile}`,
            `Align \`${changedByFile}\` in the two files`,
        );
    }
};

const resolveCodegenContext = async (cwd: string, options: LoadConfigOptions = {}): Promise<CodegenContext> => {
    const loaded = await loadConfig(cwd, options);
    await checkBindingSettings(cwd, loaded, options);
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

export { checkBindingSettings, resolveCodegenContext, type CodegenContext };
