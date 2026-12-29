import { isPathInside, warn } from "@gtkx/utils";
import { loadConfig as loadConfigFile } from "c12";
import { defu } from "defu";
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import {
    addConfigSource,
    captureConfigDependencies,
    createConfigImporter,
    setConfigDependencies,
} from "./config-dependencies.ts";
import { isRecord, missingConfigFileError } from "./config-error.ts";
import { configCandidatePaths, type ConfigResolutionOptions, localConfigSourcePaths } from "./config-source.ts";
import {
    type ApplicationConfig,
    type Config,
    graduatedFutureKeys,
    resolveConfig,
    type ResolvedConfig,
    validateConfig,
} from "./config.ts";
import { assertSupportedNodeVersion } from "./node-version.ts";
import { declaredTranslationDomain } from "./translation-domain.ts";

/** Result of loading a project's `gtkx.config.ts` file. */
type LoadedConfig = {
    /** The parsed and validated configuration, with the default application ID filled in when one stood in. */
    config: ApplicationConfig;
    /** Whether the configuration sets its own `applicationId`, rather than a default standing in for it. */
    isApplication: boolean;
    /**
     * Absolute path of the configuration file that was loaded, or of `gtkx.config.ts` in the project root
     * when a default application ID stood in for a missing file.
     */
    configFile: string;
    /** Absolute path of the project root the configuration was resolved against. */
    root: string;
    /**
     * The gettext domain: the `gtkx.translationDomain` that the project's `package.json` declares, or else the
     * `applicationId` production builds use, so a `$development` application ID shares the production catalogs.
     */
    translationDomain: string;
};

/** How a configuration file is read, shared by {@link loadConfig} and `createConfigLoader`. */
type LoadConfigOptions = {
    /**
     * Environment name such as `development`, passed to a config authored as a function. The config's matching
     * `$<mode>` block is layered over the top-level values. Without a name, the block for `NODE_ENV` is; with an empty
     * one, none is.
     */
    mode?: string | undefined;
    /** Whether to report graduated future flags; supervising processes can own these warnings. Defaults to true. */
    shouldWarnGraduatedFuture?: boolean | undefined;
    /**
     * Application ID for a project that is not an application, such as a component library running its
     * tests: it stands in for a missing `applicationId`, and for a missing configuration file unless
     * `configFile` is a file other than `gtkx.config.ts` in the project root.
     */
    defaultApplicationId?: string | undefined;
} & Partial<Record<"configFile", string | undefined>>;

/** Reads a project's configuration once per directory, caching what it loads and what it resolves. */
type ConfigLoader = {
    /** Loads the configuration file the given directory resolves to, as {@link loadConfig} does. */
    load: (cwd: string) => Promise<LoadedConfig>;
    /** Loads the configuration for the given directory and reduces it to what the build and the app need. */
    resolve: (cwd: string) => Promise<ResolvedConfig>;
};

const graduatedFutureWarnings: Map<string, string> = new Map();
const PRODUCTION_MODE = "production";
const EXTEND_KEY = "extends";
const DEFAULT_CONFIG_FILE_NAME = "gtkx.config.ts";

const recordOrEmpty = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

const modeOverrides = (layer: Record<string, unknown>, mode: string): Record<string, unknown> => ({
    ...recordOrEmpty(layer[`$${mode}`]),
    ...recordOrEmpty(recordOrEmpty(layer.$env)[mode]),
});

const configForMode = (layers: Record<string, unknown>[], mode: string | undefined): Record<string, unknown> => {
    const merged: Record<string, unknown> = defu(
        {},
        ...layers.map((layer) => (mode ? defu(modeOverrides(layer, mode), layer) : layer)),
    );

    for (const key of Object.keys(merged)) {
        if (key === EXTEND_KEY || key.startsWith("$")) {
            Reflect.deleteProperty(merged, key);
        }
    }

    return merged;
};

const productionApplicationId = (layers: Record<string, unknown>[], config: ApplicationConfig): string => {
    const { applicationId } = configForMode(layers, PRODUCTION_MODE);

    return typeof applicationId === "string" ? applicationId : config.applicationId;
};

const withDefaultApplicationId = (
    config: Record<string, unknown>,
    applicationId: string | undefined,
): Record<string, unknown> =>
    applicationId === undefined || config.applicationId !== undefined ? config : { ...config, applicationId };

const rejectMissingLocalConfig = (source: string, options: ConfigResolutionOptions): undefined => {
    const paths = localConfigSourcePaths(source, options);

    for (const path of paths) {
        addConfigSource(path);
    }

    if (paths.length > 0 && !paths.some(existsSync)) {
        throw new Error(`Extended configuration ${source} does not exist in ${options.cwd ?? process.cwd()}`);
    }
};

const withConfigDependencies = <T>(dependencies: string[], operation: () => T): T => {
    try {
        return operation();
    } catch (error) {
        if (typeof error === "object" && error !== null) {
            setConfigDependencies(error, dependencies);
        }

        throw error;
    }
};

const selectedConfigFile = (root: string, configured: string | undefined): string | undefined => {
    if (configured === undefined) {
        return undefined;
    }

    const path = resolve(root, configured);

    if (!isPathInside(root, path)) {
        throw new Error(`Configuration file ${configured} must be inside the project root ${root}`);
    }

    return relative(root, path);
};

const explicitConfigFile = (root: string, selected: string | undefined): string | undefined =>
    selected !== undefined && configCandidatePaths(root).find(existsSync) === resolve(root, selected)
        ? undefined
        : selected;

const warnGraduatedFuture = (config: unknown, root: string): void => {
    const keys = graduatedFutureKeys(config);
    const signature = keys.join(",");

    if (keys.length === 0 || graduatedFutureWarnings.get(root) === signature) {
        return;
    }

    graduatedFutureWarnings.set(root, signature);
    warn(`GTKX 2 ignores graduated future flags: ${keys.join(", ")}. Remove them from gtkx.config.ts.`);
};

const readConfigFile = (cwd: string, configFile: string | undefined, mode: string | undefined) =>
    captureConfigDependencies(() =>
        loadConfigFile<Config>({
            name: "gtkx",
            cwd,
            rcFile: false,
            globalRc: false,
            packageJson: false,
            envName: false,
            context: { mode },
            jiti: createConfigImporter(),
            resolve: rejectMissingLocalConfig,
            ...(configFile !== undefined && { configFile }),
        }),
    );

/**
 * Loads and validates the `gtkx.config.ts` file for a project.
 * @param cwd Directory the configuration file is looked up in; parent directories are not searched.
 * @param options Loading options, such as the environment mode whose overrides are applied.
 * @throws When that directory holds no configuration file, or when the configuration fails validation.
 */
const loadConfig = async (cwd: string, options: LoadConfigOptions = {}): Promise<LoadedConfig> => {
    assertSupportedNodeVersion();
    const searched = resolve(cwd);
    const requestedConfigFile = selectedConfigFile(searched, options.configFile);
    const c12ConfigFile = explicitConfigFile(searched, requestedConfigFile);
    const captured = await readConfigFile(searched, c12ConfigFile, options.mode);
    const result = captured.value;
    const configFile = result.configFile;
    const root = result.cwd ?? searched;

    const layerFiles = (result.layers ?? []).flatMap((layer) =>
        layer.configFile === undefined ? [] : [resolve(layer.cwd ?? root, layer.configFile)],
    );

    const dependencies = [...(configFile === undefined ? [] : [configFile]), ...layerFiles, ...captured.dependencies];

    const foundConfigFile =
        configFile !== undefined && existsSync(resolve(searched, configFile)) ? configFile : undefined;

    const isConfigFileOptional =
        options.defaultApplicationId !== undefined &&
        (requestedConfigFile === undefined || requestedConfigFile === DEFAULT_CONFIG_FILE_NAME);

    return withConfigDependencies(dependencies, () => {
        if (foundConfigFile === undefined && !isConfigFileOptional) {
            throw missingConfigFileError(searched, requestedConfigFile);
        }

        const layers = (result.layers ?? []).flatMap((layer) => (isRecord(layer.config) ? [layer.config] : []));
        const authored = configForMode(layers, options.mode ?? process.env.NODE_ENV);
        const config = withDefaultApplicationId(authored, options.defaultApplicationId);
        const loadedConfigFile = foundConfigFile ?? resolve(searched, DEFAULT_CONFIG_FILE_NAME);
        validateConfig(config, loadedConfigFile);

        if (options.shouldWarnGraduatedFuture !== false) {
            warnGraduatedFuture(config, root);
        }

        const loaded = {
            config,
            isApplication: authored.applicationId !== undefined,
            configFile: loadedConfigFile,
            root,
            translationDomain: declaredTranslationDomain(root) ?? productionApplicationId(layers, config),
        };

        setConfigDependencies(loaded, dependencies);

        return loaded;
    });
};

const createConfigLoader = (options: LoadConfigOptions = {}): ConfigLoader => {
    assertSupportedNodeVersion();
    const loaded: Map<string, Promise<LoadedConfig>> = new Map();
    const resolved: Map<string, Promise<ResolvedConfig>> = new Map();

    const load = (cwd: string): Promise<LoadedConfig> =>
        loaded.getOrInsertComputed(resolve(cwd), (root) => loadConfig(root, options));

    const resolveAt = async (root: string): Promise<ResolvedConfig> => {
        const { config, root: configRoot, translationDomain } = await load(root);

        return resolveConfig(config, translationDomain, configRoot);
    };

    return {
        load,
        resolve: (cwd: string): Promise<ResolvedConfig> => resolved.getOrInsertComputed(resolve(cwd), resolveAt),
    };
};

export { loadConfig, createConfigLoader, type LoadedConfig, type ConfigLoader, type LoadConfigOptions };
