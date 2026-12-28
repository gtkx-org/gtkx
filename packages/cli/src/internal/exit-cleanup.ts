import { printError } from "./errors.js";

const cleanups: Set<() => void> = new Set();

const runCleanups = (): void => {
    using stack = new DisposableStack();

    for (const cleanup of cleanups) {
        stack.defer(cleanup);
    }
};

const cleanUpByExit = (cleanup: () => void): (() => void) => {
    const run = (): void => {
        if (cleanups.delete(run)) {
            cleanup();
        }
    };

    cleanups.add(run);

    return run;
};

process.on("exit", () => {
    try {
        runCleanups();
    } catch (error) {
        printError(error);
    }
});

export { cleanUpByExit };
