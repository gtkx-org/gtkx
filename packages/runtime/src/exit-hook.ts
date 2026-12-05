import { quit } from "./lifecycle.js";

const TERMINATION_SIGNALS: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
const terminationCallbacks: (() => Promise<unknown>)[] = [];

const isSoleHandler = (signal: NodeJS.Signals): boolean => process.listenerCount(signal) === 1;

const endWithSignal = async (signal: NodeJS.Signals): Promise<void> => {
    await Promise.all(terminationCallbacks.map((callback) => callback()));
    quit();
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
};

const quitOnSignal = (signal: NodeJS.Signals): void => {
    if (isSoleHandler(signal)) {
        void endWithSignal(signal);
    }
};

/**
 * Registers a callback that runs when `SIGINT`, `SIGTERM` or `SIGHUP` arrives while no other listener handles it.
 * GTKX waits for the promise it returns, then quits and ends the process with the signal.
 *
 * @param callback Starts the work that must finish before the process ends, and resolves once it has.
 */
const onTerminationSignal = (callback: () => Promise<unknown>): void => {
    terminationCallbacks.push(callback);
};

process.on("exit", quit);

for (const signal of TERMINATION_SIGNALS) {
    process.on(signal, quitOnSignal);
}

export { onTerminationSignal };
