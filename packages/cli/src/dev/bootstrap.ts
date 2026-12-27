import { isRecord, normalizeError } from "@gtkx/utils";

type DevRunnerBootstrap = {
    entryPath: string;
    configFile: string;
    workerDir: string;
    storybookConfig?: string | undefined;
    mcpSocketPath?: string | undefined;
    headless?: boolean | undefined;
    devtools?: boolean | undefined;
};

/** Asks the supervisor to start the runner again with these arguments and variables once it exits. */
type DevRunnerRelaunch = {
    type: typeof DEV_RUNNER_RELAUNCH;
    args: string[];
    env: NodeJS.ProcessEnv;
};

const DEV_RUNNER_READY = "gtkx:dev-ready";
const DEV_RUNNER_RELAUNCH = "gtkx:dev-relaunch";
const DEV_RUNNER_RESTART = "gtkx:dev-restart";
const DEV_RUNNER_STARTED = "gtkx:dev-started";
const DEV_RUNNER_FAILED = "gtkx:dev-failed";
const DEV_RUNNER_SIGNAL_HANDLED = "gtkx:dev-signal-handled";
const WAITING_FOR_CHANGE = "Waiting for a change to restart the application...";

const parseBootstrap = (message: unknown): DevRunnerBootstrap => {
    if (
        !isRecord(message) ||
        typeof message.entryPath !== "string" ||
        message.entryPath.length === 0 ||
        typeof message.configFile !== "string" ||
        message.configFile.length === 0 ||
        typeof message.workerDir !== "string" ||
        message.workerDir.length === 0 ||
        (message.storybookConfig !== undefined && typeof message.storybookConfig !== "string") ||
        (message.mcpSocketPath !== undefined && typeof message.mcpSocketPath !== "string") ||
        (message.headless !== undefined && typeof message.headless !== "boolean") ||
        (message.devtools !== undefined && typeof message.devtools !== "boolean")
    ) {
        throw new Error("Invalid dev runner startup options");
    }

    return {
        entryPath: message.entryPath,
        configFile: message.configFile,
        workerDir: message.workerDir,
        storybookConfig: message.storybookConfig,
        mcpSocketPath: message.mcpSocketPath,
        headless: message.headless,
        devtools: message.devtools,
    };
};

const receiveDevRunnerBootstrap = (): Promise<DevRunnerBootstrap> =>
    new Promise((resolve, reject) => {
        if (process.send === undefined || !process.connected) {
            reject(new Error("The dev runner must be started by gtkx dev or gtkx storybook"));

            return;
        }

        process.once("message", (message: unknown) => {
            try {
                resolve(parseBootstrap(message));
            } catch (error) {
                reject(normalizeError(error));
            }
        });
        process.send(DEV_RUNNER_READY, (error) => {
            if (error !== null) {
                reject(error);
            }
        });
    });

const requestDevRunnerRestart = (): Promise<never> =>
    new Promise((_resolve, reject) => {
        process.send?.(DEV_RUNNER_RESTART, (error) => {
            if (error !== null) {
                reject(error);
            }
        });
    });

const isDevRunnerRelaunch = (message: unknown): message is DevRunnerRelaunch =>
    isRecord(message) && message.type === DEV_RUNNER_RELAUNCH;

const announceDevRunnerRelaunch = (args: string[]): void => {
    const relaunch: DevRunnerRelaunch = { type: DEV_RUNNER_RELAUNCH, args, env: process.env };
    process.send?.(relaunch);
};

const announceDevRunnerStarted = (): void => {
    process.send?.(DEV_RUNNER_STARTED);
};

const announceDevRunnerFailed = (): void => {
    process.send?.(DEV_RUNNER_FAILED);
};

const announceDevRunnerSignalHandled = (): void => {
    process.send?.(DEV_RUNNER_SIGNAL_HANDLED);
};

export {
    announceDevRunnerFailed,
    announceDevRunnerRelaunch,
    announceDevRunnerSignalHandled,
    announceDevRunnerStarted,
    DEV_RUNNER_FAILED,
    DEV_RUNNER_READY,
    DEV_RUNNER_RESTART,
    DEV_RUNNER_SIGNAL_HANDLED,
    DEV_RUNNER_STARTED,
    isDevRunnerRelaunch,
    receiveDevRunnerBootstrap,
    requestDevRunnerRestart,
    type DevRunnerBootstrap,
    WAITING_FOR_CHANGE,
};
