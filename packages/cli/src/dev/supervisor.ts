import {
    error,
    exitCodeForSignal,
    info,
    installedDirectory,
    installGracefulShutdown,
    isPathWithin,
    warn,
} from "@gtkx/utils";
import { type FSWatcher, watch as watchFs } from "chokidar";
import { type ChildProcess, fork as nodeFork } from "node:child_process";
import { existsSync, readFileSync, type Stats, statSync, unwatchFile, watchFile } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { DevWatch } from "../codegen/run-codegen.js";
import packageManifest from "../../package.json" with { type: "json" };
import { linkedSourcePackages } from "../internal/linked-packages.js";
import { createRetainedStagingDir } from "../internal/staging-dir.js";
import { workerPreloadArgs } from "../internal/worker-preload-args.js";
import {
    DEV_RUNNER_FAILED,
    DEV_RUNNER_READY,
    DEV_RUNNER_RESTART,
    DEV_RUNNER_SIGNAL_HANDLED,
    DEV_RUNNER_STARTED,
    type DevRunnerBootstrap,
    isDevRunnerRelaunch,
    WAITING_FOR_CHANGE,
} from "./bootstrap.js";
import { ignoreOutputErrors } from "./output-errors.js";
import { createWatchIgnore } from "./watch-ignore.js";

type SupervisorState = {
    finish: (code: number) => void;
    fail: (error: Error) => void;
    runnerPath: string;
    entryPath: string;
    configFile: string;
    workerDir: string;
    storybookConfig: string | undefined;
    mcpSocketPath: string | undefined;
    headless: boolean | undefined;
    devtools: boolean | undefined;
    onStarted: (() => void) | undefined;
    cwd: string;
    projectCli: string | null;
    execArgv: string[];
    deployOutDir: string | undefined;
    args: string[];
    env: NodeJS.ProcessEnv;
    watch: DevWatch | undefined;
    watchers: Map<string, FSWatcher>;
    sourceWatcher: FSWatcher | null;
    changedPaths: Set<string>;
    restartTimer: DebounceTimer;
    child: ChildProcess | null;
    isShuttingDown: boolean;
    isRestarting: boolean;
    isRestartPending: boolean;
    capturedChildExit: number | undefined;
};

type DevSupervisorOptions = {
    signal?: AbortSignal;
    entryPath: string;
    configFile: string;
    storybookConfig?: string | undefined;
    mcpSocketPath?: string | undefined;
    headless?: boolean | undefined;
    devtools?: boolean | undefined;
    onStarted?: (() => void) | undefined;
    cwd: string;
    execArgv: string[];
    deployOutDir: string | undefined;
    args?: string[] | undefined;
    watch?: DevWatch | undefined;
};

type RunnerOutcome = { hasFailed: boolean; isRelaunching: boolean };
type DebounceTimer = { handle: NodeJS.Timeout | null };

const DEV_RUNNER_PATH = "bin/gtkx-dev-runner.js";
const DEV_RUNNER_URL = new URL(`../../${DEV_RUNNER_PATH}`, import.meta.url);
const CLI_MANIFEST_PATH = fileURLToPath(new URL("../../package.json", import.meta.url));
const FORCE_KILL_TIMEOUT_MS = 5000;
const CONFIG_DEBOUNCE_MS = 150;
const INSTALL_POLL_INTERVAL_MS = 200;
const UNWATCHED_DIRECTORY = /\/(?:\.git|node_modules)(?:\/|$)/;

const forkRunner = ({ runnerPath, args, env, cwd, execArgv, workerDir }: SupervisorState): ChildProcess =>
    nodeFork(runnerPath, args, {
        cwd,
        env,
        stdio: "inherit",
        detached: true,
        execArgv: [...process.execArgv, ...execArgv, ...workerPreloadArgs(workerDir)],
    });

const captureShutdownExit = (state: SupervisorState, code: number | null, signal: NodeJS.Signals | null): void => {
    if (code !== null) {
        state.capturedChildExit = code;
    } else if (signal) {
        state.capturedChildExit = exitCodeForSignal(signal);
    }
};

const closeSourceWatcher = async (state: SupervisorState): Promise<void> => {
    const watcher = state.sourceWatcher;
    state.sourceWatcher = null;
    await watcher?.close();
};

const waitForChange = (state: SupervisorState): void => {
    const isIgnored = createWatchIgnore(state.cwd, state.deployOutDir);

    const watcher = watchFs([state.cwd, ...linkedSourcePackages(state.cwd)], {
        ignoreInitial: true,
        ignorePermissionErrors: true,
        ignored: (path, stats) => UNWATCHED_DIRECTORY.test(path) || isIgnored(path, stats),
    });

    state.sourceWatcher = watcher;

    watcher.on("all", (_event, path) => {
        scheduleRestart(state, [path]);
    });

    watcher.on("error", (cause) => {
        error("Project watch failed", cause);
    });

    watcher.once("ready", () => {
        info(WAITING_FOR_CHANGE);
    });
};

const handleChildExit = (
    state: SupervisorState,
    code: number | null,
    signal: NodeJS.Signals | null,
    { hasFailed, isRelaunching }: RunnerOutcome,
): void => {
    state.child = null;

    if (state.isRestarting) {
        return;
    }

    if (state.isShuttingDown) {
        captureShutdownExit(state, code, signal);

        return;
    }

    if (hasFailed) {
        waitForChange(state);

        return;
    }

    if (signal !== null) {
        error(`Application process ended by ${signal} - stopping dev runner...`);
    } else if (isRelaunching) {
        relaunchAfterExit(state);

        return;
    }

    state.finish(code ?? exitCodeForSignal(signal));
};

const relaunchWhenStopped = (state: SupervisorState, child: ChildProcess): void => {
    state.isRestarting = true;

    const forceKill = setTimeout(() => {
        warn(`Dev runner did not stop within ${String(FORCE_KILL_TIMEOUT_MS / 1000)} s - killing it to restart...`);
        child.kill("SIGKILL");
    }, FORCE_KILL_TIMEOUT_MS);

    child.once("exit", () => {
        clearTimeout(forceKill);
        relaunchAfterExit(state);
    });

    child.kill("SIGTERM");
};

const launch = (state: SupervisorState): void => {
    const child = forkRunner(state);
    const outcome: RunnerOutcome = { hasFailed: false, isRelaunching: false };
    state.child = child;
    child.once("error", state.fail);
    const isCurrentRunner = (): boolean => !state.isShuttingDown && state.child === child && !child.killed;

    child.once("message", (message: unknown) => {
        if (!isCurrentRunner()) {
            return;
        }

        if (message !== DEV_RUNNER_READY) {
            child.kill("SIGTERM");
            state.fail(new Error("Unexpected dev runner startup message"));

            return;
        }

        const bootstrap: DevRunnerBootstrap = {
            entryPath: state.entryPath,
            configFile: state.configFile,
            workerDir: state.workerDir,
            storybookConfig: state.storybookConfig,
            mcpSocketPath: state.mcpSocketPath,
            headless: state.headless,
            devtools: state.devtools,
        };

        child.send(bootstrap, (error) => {
            if (error !== null && isCurrentRunner()) {
                state.fail(error);
            }
        });
    });

    child.on("message", (message: unknown) => {
        if (message === DEV_RUNNER_RESTART && isCurrentRunner() && !state.isRestarting) {
            relaunchWhenStopped(state, child);
        }

        if (message === DEV_RUNNER_STARTED && isCurrentRunner()) {
            state.onStarted?.();
        }

        if (message === DEV_RUNNER_FAILED) {
            outcome.hasFailed = true;
        }

        if (isDevRunnerRelaunch(message)) {
            outcome.isRelaunching = true;
            state.args = message.args;
            state.env = message.env;
        }
    });

    child.on("exit", (code, signal) => {
        handleChildExit(state, code, signal, outcome);
    });
};

const runPendingRestart = (state: SupervisorState): void => {
    state.isRestarting = false;

    if (!state.isRestartPending || state.isShuttingDown) {
        return;
    }

    state.isRestartPending = false;
    void restart(state);
};

const relaunchAfterExit = (state: SupervisorState): void => {
    if (state.isShuttingDown) {
        state.isRestarting = false;

        return;
    }

    info("Restarting dev runner...");
    launch(state);
    runPendingRestart(state);
};

const isSupervisorShuttingDown = (state: SupervisorState): boolean => state.isShuttingDown;

const resolveInputsOrPrevious = (watch: DevWatch): string[] => {
    try {
        return watch.resolveInputs();
    } catch {
        return watch.inputs;
    }
};

const closeStaleWatchers = ({ watchers }: SupervisorState, targets: Set<string>): Promise<void>[] => {
    const closing: Promise<void>[] = [];

    for (const [path, watcher] of watchers) {
        if (!targets.has(path)) {
            watchers.delete(path);
            closing.push(watcher.close());
        }
    }

    return closing;
};

const isConfigPath = (watch: DevWatch, changed: string): boolean =>
    [...watch.paths, ...watch.inputs].some((target) => target === changed || target.startsWith(changed + sep));

const watchConfigDirectory = (state: SupervisorState, watch: DevWatch, path: string): Promise<void> => {
    const watcher = watchFs(path, { depth: 0, ignoreInitial: true });
    state.watchers.set(path, watcher);

    watcher.on("all", (event, changed) => {
        if (state.isShuttingDown || state.watchers.get(path) !== watcher || !isConfigPath(watch, changed)) {
            return;
        }

        if (event === "unlinkDir" && changed === path) {
            state.watchers.delete(path);
            void watcher.close();
        }

        scheduleRestart(state, [changed]);
    });

    watcher.on("error", (cause) => {
        error(`Configuration watch failed for ${path}`, cause);
    });

    return new Promise<void>((resolve) => {
        watcher
            .once("ready", resolve)
            .once("error", () => resolve())
            .on("unlinkDir", (removed) => {
                if (removed === path) {
                    resolve();
                }
            });
    });
};

const reconcileConfigWatchers = async (state: SupervisorState, paths: string[], since = Date.now()): Promise<void> => {
    const watch = state.watch;

    if (watch === undefined || state.isShuttingDown) {
        return;
    }

    watch.paths = paths;
    watch.inputs = resolveInputsOrPrevious(watch);
    const files = [...paths, ...watch.inputs];
    const targets = new Set(files.map(configWatchDirectory));
    const closing = closeStaleWatchers(state, targets);
    const unwatched = [...targets].filter((path) => !state.watchers.has(path));
    await Promise.all([...closing, ...unwatched.map((path) => watchConfigDirectory(state, watch, path))]);
    const changed = files.filter((path) => hasChangedSince(path, since));

    if (changed.length > 0 && !state.isRestartPending && !state.isShuttingDown) {
        scheduleRestart(state, changed);
    }
};

const watchInstalls = (state: SupervisorState): void => {
    for (const path of state.watch?.installRecords ?? []) {
        watchFile(path, { interval: INSTALL_POLL_INTERVAL_MS }, (current, previous) => {
            if (current.mtimeMs > previous.mtimeMs) {
                scheduleRestart(state, [path]);
            }
        });
    }
};

const consumeChangedPaths = (state: SupervisorState): string => {
    const changed = [...state.changedPaths].map((path) =>
        isPathWithin(state.cwd, path) ? relative(state.cwd, path) : path,
    );

    state.changedPaths.clear();

    return changed.length === 0 ? basename(state.configFile) : changed.join(", ");
};

const manifestVersion = (path: string): string | null => {
    if (!existsSync(path)) {
        return null;
    }

    const manifest = JSON.parse(readFileSync(path, "utf8")) as { version?: string };

    return manifest.version ?? null;
};

const followProjectCli = (state: SupervisorState): string | null => {
    const installed = manifestVersion(CLI_MANIFEST_PATH);

    if (installed !== packageManifest.version) {
        return installed === null ? "was moved or removed" : `was replaced by ${installed}`;
    }

    const projectCli = installedDirectory(state.cwd, "@gtkx/cli");

    if (projectCli === state.projectCli) {
        return null;
    }

    const resolved = projectCli === null ? null : manifestVersion(join(projectCli, "package.json"));

    if (projectCli === null || resolved === null) {
        return "was moved or removed";
    }

    if (resolved !== packageManifest.version) {
        return `was replaced by ${resolved}`;
    }

    state.projectCli = projectCli;
    state.runnerPath = join(projectCli, DEV_RUNNER_PATH);

    return null;
};

const stopForReinstalledCli = (state: SupervisorState, change: string): void => {
    error(
        `The @gtkx/cli ${packageManifest.version} this gtkx dev runs from ${change} while it was running, ` +
            "so it cannot reload the application or regenerate its bindings. Start gtkx dev again.",
    );

    void shutdownOnSignal(state, "SIGTERM").then(() => state.finish(1), state.fail);
};

const restart = async (state: SupervisorState): Promise<void> => {
    const watch = state.watch;

    if (watch === undefined || state.isShuttingDown) {
        return;
    }

    if (state.isRestarting) {
        state.isRestartPending = true;

        return;
    }

    const cliChange = followProjectCli(state);

    if (cliChange !== null) {
        stopForReinstalledCli(state, cliChange);

        return;
    }

    state.isRestarting = true;
    info(`${consumeChangedPaths(state)} changed`);
    await closeSourceWatcher(state);
    await reconcileConfigWatchers(state, watch.resolvePaths());
    const startedAt = Date.now();

    try {
        const { paths, execArgv, deployOutDir } = await watch.regenerate();
        state.execArgv = execArgv;
        state.deployOutDir = deployOutDir;
        await reconcileConfigWatchers(state, paths, startedAt);
    } catch (error_) {
        await reconcileConfigWatchers(state, watch.resolvePaths(), startedAt);
        error("Codegen failed, so nothing restarted. Fix the error and save again.", error_);

        if (state.child === null) {
            waitForChange(state);
        }

        runPendingRestart(state);

        return;
    }

    if (isSupervisorShuttingDown(state)) {
        state.isRestarting = false;

        return;
    }

    const current = state.child;

    if (current === null) {
        launch(state);
        runPendingRestart(state);

        return;
    }

    relaunchWhenStopped(state, current);
};

const scheduleRestart = (state: SupervisorState, changedPaths: string[] = []): void => {
    const timer = state.restartTimer;

    for (const path of changedPaths) {
        state.changedPaths.add(path);
    }

    if (timer.handle !== null) {
        clearTimeout(timer.handle);
    }

    timer.handle = setTimeout(() => {
        timer.handle = null;
        void restart(state);
    }, CONFIG_DEBOUNCE_MS);
};

const statIfReachable = (path: string): Stats | undefined => {
    try {
        return statSync(path, { throwIfNoEntry: false });
    } catch {
        return undefined;
    }
};

const isDirectory = (path: string): boolean => statIfReachable(path)?.isDirectory() === true;
const hasChangedSince = (path: string, since: number): boolean => (statIfReachable(path)?.ctimeMs ?? 0) > since;

const configWatchDirectory = (path: string): string => {
    let directory = dirname(path);

    while (!isDirectory(directory)) {
        const parent = dirname(directory);

        if (parent === directory) {
            break;
        }

        directory = parent;
    }

    return directory;
};

const closeWatchers = async (state: SupervisorState): Promise<void> => {
    const watchers = [...state.watchers.values()];
    state.watchers.clear();

    for (const path of state.watch?.installRecords ?? []) {
        unwatchFile(path);
    }

    await Promise.all([closeSourceWatcher(state), ...watchers.map((watcher) => watcher.close())]);
};

const shutdownOnSignal = async (state: SupervisorState, signal: NodeJS.Signals): Promise<void> => {
    state.isShuttingDown = true;
    const closed = closeWatchers(state);

    if (state.restartTimer.handle !== null) {
        clearTimeout(state.restartTimer.handle);
        state.restartTimer.handle = null;
    }

    const child = state.child;

    if (child !== null) {
        const forceKill = setTimeout(() => child.kill("SIGKILL"), FORCE_KILL_TIMEOUT_MS);

        child.on("message", (message: unknown) => {
            if (message === DEV_RUNNER_SIGNAL_HANDLED) {
                clearTimeout(forceKill);

                info(
                    `Application handles ${signal} itself - waiting for it to quit. Press Ctrl+C again to end it now.`,
                );
            }
        });

        await new Promise<void>((resolve) => {
            child.once("exit", resolve);
            child.kill(signal);
        });

        clearTimeout(forceKill);
    }

    await closed;
};

const installShutdown = (state: SupervisorState): (() => void) => {
    return installGracefulShutdown({
        onSignal: (signal) => {
            info("Received shutdown signal - stopping dev runner...");

            return shutdownOnSignal(state, signal);
        },
        onForce: () => state.child?.kill("SIGKILL"),
        forceKillAfterMs: 0,
        exitCode: (signal, isGraceful) => state.capturedChildExit ?? (isGraceful ? 0 : exitCodeForSignal(signal)),
    });
};

const createSupervisorState = (
    options: DevSupervisorOptions,
    workerDir: string,
    completion: PromiseWithResolvers<number>,
): SupervisorState => ({
    finish: completion.resolve,
    fail: completion.reject,
    runnerPath: fileURLToPath(DEV_RUNNER_URL),
    entryPath: options.entryPath,
    configFile: options.configFile,
    workerDir,
    storybookConfig: options.storybookConfig,
    mcpSocketPath: options.mcpSocketPath,
    headless: options.headless,
    devtools: options.devtools,
    onStarted: options.onStarted,
    cwd: options.cwd,
    projectCli: installedDirectory(options.cwd, "@gtkx/cli"),
    execArgv: options.execArgv,
    deployOutDir: options.deployOutDir,
    args: options.args ?? [],
    env: process.env,
    watch: options.watch,
    watchers: new Map(),
    sourceWatcher: null,
    changedPaths: new Set(),
    restartTimer: { handle: null },
    child: null,
    isShuttingDown: false,
    isRestarting: true,
    isRestartPending: false,
    capturedChildExit: undefined,
});

const runDevSupervisor = async (options: DevSupervisorOptions): Promise<number> => {
    using _output = ignoreOutputErrors();
    const completion = Promise.withResolvers<number>();
    const workerStaging = createRetainedStagingDir("workers");
    const state = createSupervisorState(options, workerStaging.retain(), completion);

    const stop = (): void => {
        void shutdownOnSignal(state, "SIGTERM").then(
            () => completion.resolve(state.capturedChildExit ?? 0),
            completion.reject,
        );
    };

    options.signal?.throwIfAborted();
    const disposeShutdown = options.signal === undefined ? installShutdown(state) : undefined;
    options.signal?.addEventListener("abort", stop, { once: true });
    watchInstalls(state);

    try {
        await Promise.race([reconcileConfigWatchers(state, options.watch?.paths ?? []), completion.promise]);

        if (!state.isShuttingDown) {
            launch(state);
            runPendingRestart(state);
        }

        const code = await completion.promise;

        if (options.signal === undefined) {
            process.exitCode = code;
        }

        return code;
    } finally {
        options.signal?.removeEventListener("abort", stop);
        disposeShutdown?.();
        await closeWatchers(state);
        workerStaging.release();

        if (state.restartTimer.handle !== null) {
            clearTimeout(state.restartTimer.handle);
        }
    }
};

export { runDevSupervisor };
