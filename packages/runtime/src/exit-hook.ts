import { MAX_TIMER_DELAY } from "./keep-alive.js";
import { quit } from "./lifecycle.js";

const TERMINATION_SIGNALS: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
const terminationCallbacks: (() => Promise<unknown>)[] = [];

/**
 * Returns how many listeners `signal-exit`, which packages such as `execa` depend on, has on each signal: one per
 * loaded copy. They end the process once no other listener is left, so they wait for GTKX to go first and must not
 * count as handling the signal. Version 4 counts its copies on `globalThis` and version 3 on `process`.
 */
const getSignalExitListenerCount = (): number => {
    const emitters = [
        Reflect.get(globalThis, Symbol.for("signal-exit emitter")),
        Reflect.get(process, "__signal_exit_emitter__"),
    ] as ({ count: number } | undefined)[];

    return emitters.reduce((total, emitter) => total + (emitter?.count ?? 0), 0);
};

/** Returns how many listeners handle `signal` besides GTKX's own. Listeners of the `signal-exit` package do not count. */
const getSignalHandlerCount = (signal: NodeJS.Signals): number =>
    process.listenerCount(signal) - 1 - getSignalExitListenerCount();

const endWithSignal = async (signal: NodeJS.Signals): Promise<void> => {
    await Promise.all(terminationCallbacks.map((callback) => callback()));
    quit();
    process.off(signal, quitOnSignal);
    // Node delivers the signal on a later turn while signal-exit still listens, so the event loop must not drain first.
    setInterval(() => {}, MAX_TIMER_DELAY);
    process.kill(process.pid, signal);
};

const quitOnSignal = (signal: NodeJS.Signals): void => {
    if (getSignalHandlerCount(signal) === 0) {
        void endWithSignal(signal);
    }
};

/**
 * Registers a callback that runs when `SIGINT`, `SIGTERM` or `SIGHUP` arrives while no other listener handles it.
 * Listeners of the `signal-exit` package do not count. GTKX waits for the promise it returns, then quits and ends the
 * process with the signal.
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

export { getSignalHandlerCount, onTerminationSignal, TERMINATION_SIGNALS };
