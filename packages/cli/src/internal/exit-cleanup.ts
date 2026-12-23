import { printError } from "./errors.js";

const cleanups: Set<() => void> = new Set();

const runCleanups = (): void => {
    using stack = new DisposableStack();

    for (const cleanup of cleanups) {
        stack.defer(cleanup);
    }
};

/** Returns a function that runs `cleanup` once. The process runs it on exit when nothing called it before. */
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
