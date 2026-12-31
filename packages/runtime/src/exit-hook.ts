import { MAX_TIMER_DELAY, setKeptAlive } from "./keep-alive.js";
import { quit, shutdownCallbacks } from "./lifecycle.js";

const TERMINATION_SIGNALS: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
const terminationCallbacks: (() => Promise<unknown>)[] = [];
let isHandlingSignals = false;

const getSignalExitListenerCount = (): number => {
    const emitters = [
        Reflect.get(globalThis, Symbol.for("signal-exit emitter")),
        Reflect.get(process, "__signal_exit_emitter__"),
    ] as ({ count: number } | undefined)[];

    return emitters.reduce((total, emitter) => total + (emitter?.count ?? 0), 0);
};

const getSignalHandlerCount = (signal: NodeJS.Signals): number =>
    process.listeners(signal).filter((listener) => listener !== quitOnSignal).length - getSignalExitListenerCount();

const raise = (signal: NodeJS.Signals): void => {
    process.off(signal, quitOnSignal);
    setInterval(() => {}, MAX_TIMER_DELAY);
    process.kill(process.pid, signal);
};

const endWithSignal = async (signal: NodeJS.Signals): Promise<void> => {
    await Promise.all(terminationCallbacks.map((callback) => callback()));

    try {
        quit();
    } catch (error) {
        setImmediate(raise, signal);
        throw error;
    }

    raise(signal);
};

const quitOnSignal = (signal: NodeJS.Signals): void => {
    if (getSignalHandlerCount(signal) === 0) {
        void endWithSignal(signal);
    }
};

const handleTerminationSignals = (): void => {
    if (isHandlingSignals) {
        return;
    }

    isHandlingSignals = true;

    for (const signal of TERMINATION_SIGNALS) {
        process.on(signal, quitOnSignal);
    }
};

/**
 * Keeps the Node event loop alive for native work in a helper process. This switch is not reference counted:
 * coordinate overlapping operations and disable it only after the last operation finishes. Application elements
 * manage this automatically, and pending GTKX promises hold the event loop on their own. Calling {@link quit}
 * releases the hold and prevents it from being enabled again.
 *
 * Once it has been enabled, GTKX handles `SIGINT`, `SIGTERM` and `SIGHUP`, as it does after {@link onExit}.
 *
 * @param isEnabled `true` to hold the event loop open, `false` to release it.
 */
const keepAlive = (isEnabled: boolean): void => {
    if (isEnabled) {
        handleTerminationSignals();
    }

    setKeptAlive(isEnabled);
};

/**
 * Registers a callback to run once when the process quits, before the native
 * runtime is torn down.
 *
 * From then on GTKX handles `SIGINT`, `SIGTERM` and `SIGHUP`: it runs the callbacks, then ends the process with the
 * signal. When the process has a listener of its own for the signal, that listener has to end it. Node.js calls signal
 * listeners from its event loop, so the signal waits for synchronous code that is running.
 *
 * @param callback Invoked during shutdown.
 */
const onExit = (callback: () => void): void => {
    handleTerminationSignals();
    shutdownCallbacks.push(callback);
};

const onTerminationSignal = (callback: () => Promise<unknown>): void => {
    terminationCallbacks.push(callback);
};

process.on("exit", quit);

export { getSignalHandlerCount, keepAlive, onExit, onTerminationSignal, TERMINATION_SIGNALS };
