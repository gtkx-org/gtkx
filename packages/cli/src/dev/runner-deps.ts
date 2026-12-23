import type { ConfigLoader } from "@gtkx/config";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { onExit } from "@gtkx/runtime";
import { error, errorCode, info, installGracefulShutdown, isRecord, warn } from "@gtkx/utils";
import { watch } from "chokidar";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";
import type { ApplicationState, DevRunnerDeps } from "./runner.js";
import { hasUnstagedFontImport } from "../internal/font-staging.js";
import { digestFor, openWorkerSources, type WorkerSource } from "../internal/worker-sources.js";
import type { ProjectStaging } from "../internal/project-staging.js";
import { reportMcpApplicationError, startMcpClient, stopMcpClient } from "../mcp/index.js";
import {
    cacheTestingModule,
    mergeTestingModule,
    type TestingInternalModule,
    type TestingPublicModule,
} from "../mcp/testing-loader.js";
import { incompatibleExportName, isRefreshBoundary, performRefresh, staleExportName } from "../refresh-runtime.js";
import { gtkxFastRefresh } from "../vite-plugins/fast-refresh/swc-refresh.js";
import { gtkxGlobalStyles } from "../vite-plugins/global-styles.js";
import { gtkxVitePlugins } from "../vite-plugins/index.js";
import { gtkxReactDomPrebundle } from "../vite-plugins/react-dom-prebundle.js";
import { announceDevRunnerFailed, announceDevRunnerStarted, requestDevRunnerRestart } from "./bootstrap.js";
import { type CatalogWrites, createCatalogWrites } from "./catalog-writes.js";
import type { WatchedChange } from "./change-queue.js";
import { disconnectDevTools } from "./devtools.js";
import { AWAIT_WRITE_FINISH } from "./vite-dev-server.js";

type DevRunnerDepsOptions = {
    translationDomain: string;
    mcpApplicationId: string;
    loadConfig: ConfigLoader;
    mcpSocketPath?: string | undefined;
    headless?: boolean | undefined;
    staging: ProjectStaging;
    localeDir?: string | null | undefined;
    startupSignals: Disposable;
    hasStoreChanged: () => boolean;
};

type ApplicationRuns = {
    runAsync: (this: Gio.Application, argv: readonly string[] | null) => Promise<number>;
};

const DEV_MODE = "development";
const APPLICATION_POLL_INTERVAL_MS = 50;
const PENDING_WORK_GRACE_MS = 3000;
const registeredApplications: WeakSet<object> = new WeakSet();
const remoteApplications: WeakSet<object> = new WeakSet();
let startedApplication: Gio.Application | null = null;

const currentApplicationId = (configuredId: string): string | null => {
    const application = Gio.Application.getDefault() ?? startedApplication;

    return application === null ? null : (application.applicationId ?? configuredId);
};

const currentApplicationRegistrationState = (): ApplicationState => {
    const application = Gio.Application.getDefault() ?? startedApplication;

    if (application === null) {
        return "unregistered";
    }

    if (remoteApplications.has(application)) {
        return "remote";
    }

    if (!application.getIsRegistered()) {
        return registeredApplications.has(application) ? "shutDown" : "unregistered";
    }

    registeredApplications.add(application);

    return application.getIsRemote() ? "remote" : "primary";
};

const recordStartedApplication = (application: Gio.Application): void => {
    startedApplication = application;

    if (application.getIsRegistered() && application.getIsRemote()) {
        remoteApplications.add(application);
    }
};

const watchApplicationRuns = (): void => {
    const runs: ApplicationRuns = Gio.Application.prototype;
    const { runAsync } = runs;

    runs.runAsync = function (argv) {
        const completion = runAsync.call(this, argv);
        recordStartedApplication(this);

        return completion;
    };
};

const watchApplicationShutdown = (onShutdown: () => void): void => {
    GObject.ObjectClass.peek(Gio.Application);
    const signalId = GObject.signalLookup("shutdown", Gio.Application);
    const hookId = GObject.signalAddEmissionHook(signalId, 0, (_hint, values) => {
        const application = values[0]?.getObject();

        if (application && (application === Gio.Application.getDefault() || registeredApplications.has(application))) {
            registeredApplications.add(application);
            onShutdown();
        }

        return true;
    });

    onExit(() => GObject.signalRemoveEmissionHook(signalId, hookId));
};

const waitForApplicationId = async (
    configuredId: string,
    timeoutMs: number,
    shouldKeepWaiting: () => boolean,
): Promise<string | null> => {
    const deadline = Date.now() + timeoutMs;
    let applicationId = currentApplicationId(configuredId);

    while (applicationId === null && Date.now() < deadline && shouldKeepWaiting()) {
        await new Promise((resolve) => setTimeout(resolve, APPLICATION_POLL_INTERVAL_MS));
        applicationId = currentApplicationId(configuredId);
    }

    return applicationId;
};

const readFileRevision = (path: string): Promise<string> => readFile(path, "utf8");

const parseWorkerSource = (message: unknown): WorkerSource => {
    if (!isRecord(message) || typeof message.path !== "string" || typeof message.digest !== "string") {
        throw new Error("Invalid worker source message");
    }

    return { path: message.path, digest: message.digest };
};

const currentDigest = (path: string): string | null => {
    try {
        return digestFor(readFileSync(path));
    } catch (cause) {
        if (errorCode(cause) === "ENOENT") {
            return null;
        }

        throw cause;
    }
};

const watchWorkerSource = (source: WorkerSource, onChange: (change: WatchedChange) => void): void => {
    const watcher = watch(source.path, {
        ignoreInitial: true,
        persistent: false,
        awaitWriteFinish: AWAIT_WRITE_FINISH,
    });
    watcher.on("all", (event, path) => {
        if (event === "add" || event === "change" || event === "unlink") {
            onChange({ event, path });
        }
    });
    watcher.on("error", (cause) => {
        error(`Worker module watch failed for ${source.path}`, cause);
    });
    watcher.once("ready", () => {
        if (currentDigest(source.path) !== source.digest) {
            onChange({ event: "change", path: source.path });
        }
    });
};

const watchWorkerSources = (onSource: (path: string) => void, onChange: (change: WatchedChange) => void): void => {
    const digests = new Map<string, string>();
    openWorkerSources().onmessage = (event) => {
        const source = parseWorkerSource(event.data);
        const known = digests.get(source.path);

        if (known === undefined) {
            digests.set(source.path, source.digest);
            onSource(source.path);
            watchWorkerSource(source, onChange);
        } else if (known !== source.digest) {
            onChange({ event: "change", path: source.path });
        }
    };
};

const hasApplicationErrorHandler = (): boolean => process.listenerCount("uncaughtException") > 0;

const watchUncaughtErrors = (onUncaughtError: (cause: unknown) => void, isShuttingDown: () => boolean): void => {
    process.once("uncaughtExceptionMonitor", () => {
        process.prependOnceListener("exit", (code) => {
            if (code !== 0 && !isShuttingDown()) {
                error(`Application exited with status ${String(code)} after an uncaught error.`);
                announceDevRunnerFailed();
            }
        });
    });

    process.addUncaughtExceptionCaptureCallback((cause) => {
        if (hasApplicationErrorHandler()) {
            return false;
        }

        onUncaughtError(cause);

        return true;
    });
};

const devPlugins =
    (configFile: string, catalogWrites: CatalogWrites, options: DevRunnerDepsOptions): DevRunnerDeps["plugins"] =>
    (entryPath) => [
        gtkxGlobalStyles(),
        ...gtkxVitePlugins({
            mode: DEV_MODE,
            entryPath,
            configFile,
            loadConfig: options.loadConfig,
            onCatalogsWritten: catalogWrites.record,
            shouldWarnGraduatedFuture: false,
            staging: options.staging,
            localeDir: options.localeDir,
        }),
        ...gtkxFastRefresh(),
        gtkxReactDomPrebundle(),
    ];

const withoutResources = (resources: readonly string[], excluded: readonly string[]): string[] => {
    const remaining = [...excluded];

    return resources.filter((resource) => {
        const index = remaining.indexOf(resource);

        if (index === -1) {
            return true;
        }

        remaining.splice(index, 1);

        return false;
    });
};

const describeResources = (resources: readonly string[]): string => {
    const counts = Map.groupBy(resources, (resource) => resource);

    return [...counts]
        .map(([resource, { length }]) => (length === 1 ? resource : `${resource} (${length})`))
        .join(", ");
};

const warnAboutPendingWork = (runnerResources: readonly string[]): void => {
    const pending = withoutResources(process.getActiveResourcesInfo(), runnerResources);
    const holders = pending.length === 0 ? "" : `: ${describeResources(pending)}`;

    warn(
        `The application quit ${PENDING_WORK_GRACE_MS / 1000} s ago, but pending work still keeps the process running${holders}. ` +
            "A built application would keep running without a window until that work ends; clear timers, abort requests and kill child processes when components unmount, and avoid module-level timers.",
    );
};

const createExitWhenIdle = (): ((code: number) => void) => {
    const runnerResources = process.getActiveResourcesInfo();

    return (code) => {
        process.exitCode = code;
        process.channel?.unref();
        setTimeout(() => {
            warnAboutPendingWork(runnerResources);
            process.exit(code);
        }, PENDING_WORK_GRACE_MS).unref();
    };
};

const createDevRunnerDeps = (
    configFile: string,
    deployOutDir: string | undefined,
    catalogWrites: CatalogWrites,
    options: DevRunnerDepsOptions,
): DevRunnerDeps => ({
    createServer,
    waitForApplicationId: (timeoutMs, shouldKeepWaiting) =>
        waitForApplicationId(options.mcpApplicationId, timeoutMs, shouldKeepWaiting),
    translationDomain: options.translationDomain,
    mcpApplicationId: options.mcpApplicationId,
    startMcpClient: (applicationId, loadAppModule, reportUncaughtError) => {
        const loadTesting = cacheTestingModule(async () => {
            const [publicApi, internals] = await Promise.all([
                loadAppModule("@gtkx/testing") as Promise<TestingPublicModule>,
                loadAppModule("@gtkx/testing/internal") as Promise<TestingInternalModule>,
            ]);

            return mergeTestingModule(publicApi, internals);
        });

        return startMcpClient(
            applicationId,
            loadTesting,
            reportUncaughtError,
            options.headless === true,
            options.mcpSocketPath,
        );
    },
    stopMcpClient,
    disconnectDevTools,
    reportApplicationError: reportMcpApplicationError,
    watchApplicationRuns,
    watchApplicationShutdown,
    watchUncaughtErrors,
    hasApplicationErrorHandler,
    watchWorkerSources,
    getApplicationRegistrationState: currentApplicationRegistrationState,
    hasStoreChanged: options.hasStoreChanged,
    installShutdownHandlers: (onSignal) => {
        options.startupSignals[Symbol.dispose]();
        installGracefulShutdown({ onSignal });
    },
    quitDefaultApplication: () => {
        const application = Gio.Application.getDefault();

        if (application) {
            application.quit();
        }
    },
    performRefresh,
    isRefreshBoundary,
    incompatibleExportName,
    staleExportName,
    readFileRevision,
    hasWrittenCatalog: catalogWrites.hasWritten,
    hasUnstagedFontImport: (root, path) => hasUnstagedFontImport(options.staging.fonts, root, path),
    deployOutDir,
    plugins: devPlugins(configFile, catalogWrites, options),
    log: info,
    announceStarted: announceDevRunnerStarted,
    exit: (code: number): never => process.exit(code),
    exitWhenIdle: createExitWhenIdle(),
    restart: requestDevRunnerRestart,
});

const defaultDevRunnerDeps = (
    configFile: string,
    deployOutDir: string | undefined,
    options: DevRunnerDepsOptions,
): DevRunnerDeps => createDevRunnerDeps(configFile, deployOutDir, createCatalogWrites(), options);

export { defaultDevRunnerDeps };
