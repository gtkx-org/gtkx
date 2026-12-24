import {
    createLogger,
    type InlineConfig,
    type Logger,
    type LogOptions,
    type Plugin,
    type ResolvedConfig,
    type ViteDevServer,
} from "vite";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ProjectViteOptions } from "../internal/project-vite-options.js";
import { gtkxRendererLibraries } from "../vite-plugins/renderer-libraries.js";
import { isRepeatedRegistration } from "./type-registration.js";
import { createWatchIgnore } from "./watch-ignore.js";

type DevServerWatchEvent = "add" | "change" | "unlink";

type DevLogger = {
    logger: Logger;
    silenceErrors(): void;
};

const AWAIT_WRITE_FINISH = { stabilityThreshold: 50, pollInterval: 10 };
const ENV_FILE_SUFFIXES = ["", ".local"];
const CLIENT_ENVIRONMENT_TAG = "(client)";
const TSCONFIG_FILENAME = "tsconfig.json";

const envFilesForMode = (config: ResolvedConfig): string[] => {
    const envDir = config.envDir;

    if (envDir === false) {
        return [];
    }

    return ENV_FILE_SUFFIXES.flatMap((suffix) => [
        join(envDir, `.env${suffix}`),
        join(envDir, `.env.${config.mode}${suffix}`),
    ]);
};

const isServerConfigFile = (config: ResolvedConfig, changedPath: string): boolean => {
    if (
        changedPath === config.configFile ||
        config.configFileDependencies.includes(changedPath) ||
        basename(changedPath) === TSCONFIG_FILENAME
    ) {
        return true;
    }

    return envFilesForMode(config).includes(changedPath);
};

/**
 * Leaves it to the dev runner to choose which modules of the running application load again. Vite drops the importers of
 * a changed module along with it, and each would then run a second time beside the copy that the application still uses.
 * Here only those that failed to load go with it, since the changed module can be what they failed for. Each module that
 * is dropped leaves `requested`, the ids of the modules that the application asked for.
 */
const keepLoadedModules = ({ environments }: ViteDevServer, requested: Set<string>): void => {
    const { moduleGraph } = environments.ssr;
    const invalidateModule = moduleGraph.invalidateModule.bind(moduleGraph);

    moduleGraph.onFileChange = (): void => undefined;
    moduleGraph.invalidateModule = (module, invalidated = new Set(), ...options): void => {
        if (invalidated.size > 0 && module.ssrError === null) {
            return;
        }

        const { id, ssrModule } = module;

        if (id !== null) {
            requested.delete(id);
        }

        invalidateModule(module, invalidated, ...options);
        module.ssrModule = ssrModule;
    };
};

const runnerUpdatesPlugin = (): Plugin => ({
    name: "gtkx:runner-updates",
    enforce: "post",

    hotUpdate() {
        return [];
    },
});

const isClientEnvironmentLog = (options: LogOptions | undefined): boolean =>
    options?.environment !== undefined && stripVTControlCharacters(options.environment) === CLIENT_ENVIRONMENT_TAG;

const createDevLogger = (): DevLogger => {
    const logger = createLogger();
    let isSilenced = false;

    return {
        logger: {
            ...logger,
            get hasWarned() {
                return logger.hasWarned;
            },
            info: (message, options) => {
                if (!isClientEnvironmentLog(options)) {
                    logger.info(message, options);
                }
            },
            error: (message, options) => {
                if (!isSilenced && !isRepeatedRegistration(options?.error)) {
                    logger.error(message, options);
                }
            },
        },
        silenceErrors: () => {
            isSilenced = true;
        },
    };
};

const createDevServerConfig = (
    root: string,
    deployOutDir: string | undefined,
    projectOptions: ProjectViteOptions,
    plugins: Plugin[],
    logger: Logger,
): InlineConfig => ({
    ...projectOptions,
    root,
    appType: "custom",
    customLogger: logger,
    plugins: [projectOptions.plugins, gtkxRendererLibraries(), ...plugins, runnerUpdatesPlugin()],
    server: {
        middlewareMode: true,
        ws: false,
        watch: {
            ignored: createWatchIgnore(root, deployOutDir),
            awaitWriteFinish: AWAIT_WRITE_FINISH,
        },
    },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { dedupe: ["@gtkx/gi", "@gtkx/jsx"] },
    ssr: {
        external: true,
        noExternal: [/^@gtkx\/(?!(?:native|gi|gl|runtime|utils|css)(?:\/|$))/, /[/\\]\.gtkx[/\\]/],
    },
});

export {
    AWAIT_WRITE_FINISH,
    createDevLogger,
    createDevServerConfig,
    type DevLogger,
    type DevServerWatchEvent,
    isServerConfigFile,
    keepLoadedModules,
};
