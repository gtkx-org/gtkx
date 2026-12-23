import { exitCodeForSignal, installGracefulShutdown } from "@gtkx/utils";

type StopWork = (signal: NodeJS.Signals) => Promise<unknown>;

const runningWork: Set<StopWork> = new Set();

const stopRunningWork = async (signal: NodeJS.Signals): Promise<void> => {
    await Promise.all([...runningWork].map((stop) => stop(signal)));
};

/**
 * Registers work that writes files outside the JavaScript thread. A signal calls `stop`, then waits for its promise
 * before the process exits. Returns a function to call once the work has ended.
 */
const stopBeforeExit = (stop: StopWork): (() => void) => {
    runningWork.add(stop);

    return () => {
        runningWork.delete(stop);
    };
};

/**
 * Makes `SIGINT`, `SIGTERM` and `SIGHUP` stop the running work and exit the process, so that its `exit` listeners
 * clean up, and then end it with the same signal. Dispose the result before other handlers take over.
 */
const exitOnSignal = (): Disposable => {
    const dispose = installGracefulShutdown({
        onSignal: async (signal) => {
            process.once("exit", () => {
                dispose();
                process.kill(process.pid, signal);
            });
            await stopRunningWork(signal);
        },
        onForce: () => void stopRunningWork("SIGKILL"),
        exitCode: exitCodeForSignal,
    });

    return { [Symbol.dispose]: dispose };
};

export { exitOnSignal, stopBeforeExit };
