import type { ConfigLoader } from "@gtkx/config";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { onExit } from "@gtkx/runtime";
import { getSignalHandlerCount, setRelaunchHandler, TERMINATION_SIGNALS } from "@gtkx/runtime/internal";
import { error, info, isRecord, warn } from "@gtkx/utils";
import { watch } from "chokidar";
import { openSync, readFileSync, statSync, watch as watchFile } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Plugin } from "vite";
import type { ProjectStaging } from "../internal/project-staging.js";
import type { ProjectViteOptions } from "../internal/project-vite-options.js";
import type { WatchedChange } from "./change-queue.js";
import type { LoadedCatalogs } from "./loaded-catalogs.js";
import type { ApplicationState, DevRunnerDeps, LoadAppModule } from "./runner.js";
import { hasUnstagedFontImport } from "../internal/font-staging.js";
import { writeWorkerEnv } from "../internal/worker-env.js";
import { type WorkerSource, workerSourcesPath } from "../internal/worker-files.js";
import { reportMcpApplicationError, startMcpClient, stopMcpClient } from "../mcp/index.js";
import {
    cacheTestingModule,
    mergeTestingModule,
    type TestingInternalModule,
    type TestingModule,
    type TestingPublicModule,
} from "../mcp/testing-loader.js";
import { incompatibleExportName, isRefreshBoundary, performRefresh, staleExportName } from "../refresh-runtime.js";
import { gtkxFastRefresh } from "../vite-plugins/fast-refresh/oxc-refresh.js";
import { gtkxGlobalStyles } from "../vite-plugins/global-styles.js";
import { gtkxVitePlugins } from "../vite-plugins/index.js";
import { gtkxReactDomPrebundle } from "../vite-plugins/react-dom-prebundle.js";
import {
    announceDevRunnerFailed,
    announceDevRunnerRelaunch,
    announceDevRunnerSignalHandled,
    announceDevRunnerStarted,
    requestDevRunnerRestart,
} from "./bootstrap.js";
import { disconnectDevTools } from "./devtools.js";
import { AWAIT_WRITE_FINISH } from "./vite-dev-server.js";

type DevRunnerDepsOptions = {
    translationDomain: string;
    applicationId: string;
    loadConfig: ConfigLoader;
    projectViteOptions: ProjectViteOptions;
    mcpSocketPath?: string | undefined;
    headless?: boolean | undefined;
    staging: ProjectStaging;
    localeDir?: string | null | undefined;
    workerDir: string;
    startupSignals: Disposable;
    startedAt: number;
    loadedCatalogs: LoadedCatalogs;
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

const parseWorkerSource = (report: string): WorkerSource => {
    const source: unknown = JSON.parse(report);

    if (!isRecord(source) || typeof source.path !== "string" || typeof source.modifiedAt !== "number") {
        throw new Error("Invalid worker source report");
    }

    return { path: source.path, modifiedAt: source.modifiedAt };
};

const isWorkerSourceEdited = ({ path, modifiedAt }: WorkerSource): boolean => {
    const stats = statSync(path, { throwIfNoEntry: false });

    return stats !== undefined && stats.mtimeMs !== modifiedAt;
};

const watchWorkerSource = (source: WorkerSource, onChange: (change: WatchedChange) => void): void => {
    const watcher = watch(source.path, {
        ignoreInitial: true,
        persistent: false,
        awaitWriteFinish: AWAIT_WRITE_FINISH,
    });

    watcher.on("all", (event, path) => {
        if ((event === "add" || event === "change") && isWorkerSourceEdited(source)) {
            onChange({ event, path });
        }
    });

    watcher.on("error", (cause) => {
        error(`Worker or child module watch failed for ${source.path}`, cause);
    });

    watcher.once("ready", () => {
        if (isWorkerSourceEdited(source)) {
            onChange({ event: "change", path: source.path });
        }
    });
};

const watchReports = (path: string, onReport: (report: string) => void): void => {
    const descriptor = openSync(path, "r");
    let unfinished = Buffer.alloc(0);

    const readReports = (): void => {
        const contents = Buffer.concat([unfinished, readFileSync(descriptor)]);
        const end = contents.lastIndexOf("\n") + 1;
        unfinished = contents.subarray(end);

        for (const report of contents.toString("utf8", 0, end).split("\n").slice(0, -1)) {
            onReport(report);
        }
    };

    watchFile(path, { persistent: false }, readReports);
    readReports();
};

const watchWorkerSources = (
    workerDir: string,
    sources: Map<string, WorkerSource>,
    onChange: (change: WatchedChange) => void,
): void => {
    watchReports(workerSourcesPath(workerDir), (report) => {
        const source = parseWorkerSource(report);
        const known = sources.get(source.path);

        if (known === undefined) {
            sources.set(source.path, source);
            watchWorkerSource(source, onChange);
        } else if (known.modifiedAt !== source.modifiedAt) {
            onChange({ event: "change", path: source.path });
        }
    });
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

const gtkxWorkerEnv = (workerDir: string): Plugin => ({
    name: "gtkx:worker-env",

    configResolved({ env }) {
        writeWorkerEnv(workerDir, env);
    },
});

const devPlugins =
    (configFile: string, options: DevRunnerDepsOptions): DevRunnerDeps["plugins"] =>
    (entryPath) => [
        gtkxGlobalStyles(),
        ...gtkxVitePlugins({
            mode: DEV_MODE,
            entryPath,
            configFile,
            applicationId: options.applicationId,
            loadConfig: options.loadConfig,
            onCatalogsWritten: options.loadedCatalogs.recordMerges,
            shouldWarnGraduatedFuture: false,
            staging: options.staging,
            localeDir: options.localeDir,
        }),
        ...gtkxFastRefresh(),
        gtkxReactDomPrebundle(),
        gtkxWorkerEnv(options.workerDir),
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

const loadTestingModule = async (loadAppModule: LoadAppModule): Promise<TestingModule> => {
    const [publicApi, internals] = await Promise.all([
        loadAppModule("@gtkx/testing") as Promise<TestingPublicModule>,
        loadAppModule("@gtkx/testing/internal") as Promise<TestingInternalModule>,
    ]);

    return mergeTestingModule(publicApi, internals);
};

const mcpClientStarter =
    ({ headless, mcpSocketPath }: DevRunnerDepsOptions): DevRunnerDeps["startMcpClient"] =>
    (applicationId, loadAppModule, reportUncaughtError) =>
        startMcpClient({
            applicationId,
            loadTesting: cacheTestingModule(() => loadTestingModule(loadAppModule)),
            reportUncaughtError,
            isHeadless: headless === true,
            ...(mcpSocketPath !== undefined && { socketPath: mcpSocketPath }),
        });

const installShutdownHandlers = (startupSignals: Disposable, onSignal: (signal: NodeJS.Signals) => void): void => {
    startupSignals[Symbol.dispose]();

    for (const signal of TERMINATION_SIGNALS) {
        process.on(signal, onSignal);
    }
};

const quitDefaultApplication = (): void => {
    const application = Gio.Application.getDefault();

    if (application) {
        application.quit();
    }
};

const defaultDevRunnerDeps = (
    configFile: string,
    deployOutDir: string | undefined,
    options: DevRunnerDepsOptions,
): DevRunnerDeps => ({
    createServer,
    waitForApplicationId: (timeoutMs, shouldKeepWaiting) =>
        waitForApplicationId(options.applicationId, timeoutMs, shouldKeepWaiting),
    translationDomain: options.translationDomain,
    mcpApplicationId: options.applicationId,
    startMcpClient: mcpClientStarter(options),
    stopMcpClient,
    disconnectDevTools,
    reportApplicationError: reportMcpApplicationError,
    watchApplicationRuns,
    watchApplicationShutdown,
    watchApplicationRelaunch: setRelaunchHandler,
    watchUncaughtErrors,
    hasApplicationErrorHandler,
    watchWorkerSources: (sources, onChange) => {
        watchWorkerSources(options.workerDir, sources, onChange);
    },
    isWorkerSourceEdited,
    getApplicationRegistrationState: currentApplicationRegistrationState,
    startedAt: options.startedAt,
    hasStoreChanged: options.hasStoreChanged,
    installShutdownHandlers: (onSignal) => {
        installShutdownHandlers(options.startupSignals, onSignal);
    },
    hasApplicationSignalHandler: (signal) => getSignalHandlerCount(signal) > 1,
    quitDefaultApplication,
    performRefresh,
    isRefreshBoundary,
    incompatibleExportName,
    staleExportName,
    readFileRevision,
    isLoadedCatalogCurrent: options.loadedCatalogs.isCurrent,
    hasUnstagedFontImport: (root, path) => hasUnstagedFontImport(options.staging.fonts, root, path),
    deployOutDir,
    projectViteOptions: options.projectViteOptions,
    plugins: devPlugins(configFile, options),
    log: info,
    announceStarted: announceDevRunnerStarted,
    announceRelaunch: announceDevRunnerRelaunch,
    announceSignalHandled: announceDevRunnerSignalHandled,
    exit: (code: number): never => process.exit(code),
    exitWhenIdle: createExitWhenIdle(),
    restart: requestDevRunnerRestart,
});

export { defaultDevRunnerDeps };
