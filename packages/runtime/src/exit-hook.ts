import { MAX_TIMER_DELAY } from "./keep-alive.js";
import { quit } from "./lifecycle.js";

const TERMINATION_SIGNALS: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
const terminationCallbacks: (() => Promise<unknown>)[] = [];

const getSignalExitListenerCount = (): number => {
    const emitters = [
        Reflect.get(globalThis, Symbol.for("signal-exit emitter")),
        Reflect.get(process, "__signal_exit_emitter__"),
    ] as ({ count: number } | undefined)[];

    return emitters.reduce((total, emitter) => total + (emitter?.count ?? 0), 0);
};

const getSignalHandlerCount = (signal: NodeJS.Signals): number =>
    process.listenerCount(signal) - 1 - getSignalExitListenerCount();

const endWithSignal = async (signal: NodeJS.Signals): Promise<void> => {
    await Promise.all(terminationCallbacks.map((callback) => callback()));
    quit();
    process.off(signal, quitOnSignal);
    setInterval(() => {}, MAX_TIMER_DELAY);
    process.kill(process.pid, signal);
};

const quitOnSignal = (signal: NodeJS.Signals): void => {
    if (getSignalHandlerCount(signal) === 0) {
        void endWithSignal(signal);
    }
};

const onTerminationSignal = (callback: () => Promise<unknown>): void => {
    terminationCallbacks.push(callback);
};

process.on("exit", quit);

for (const signal of TERMINATION_SIGNALS) {
    process.on(signal, quitOnSignal);
}

export { getSignalHandlerCount, onTerminationSignal, TERMINATION_SIGNALS };
