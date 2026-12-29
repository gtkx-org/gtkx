import { exitCodeForSignal, installGracefulShutdown } from "@gtkx/utils";

type StopWork = (signal: NodeJS.Signals) => Promise<unknown>;

const runningWork: Set<StopWork> = new Set();

const stopRunningWork = async (signal: NodeJS.Signals): Promise<void> => {
    await Promise.all([...runningWork].map((stop) => stop(signal)));
};

const stopBeforeExit = (stop: StopWork): (() => void) => {
    runningWork.add(stop);

    return () => {
        runningWork.delete(stop);
    };
};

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
