import { stopKeepingAlive } from "./keep-alive.js";
import { quit as nativeQuit } from "./native.js";
import { getFieldHandles } from "./registry.js";

const shutdownCallbacks: (() => void)[] = [];
/**
 * Runs every registered exit callback, disposes the objects that only JavaScript
 * still references while their JavaScript vfuncs and signal handlers can still
 * run, and shuts down the native runtime. An instance of a registered class
 * that GTK or a library still holds keeps the objects its public fields hold,
 * directly or in an array, set or map, until it ends. Safe to call more than
 * once; only the first call takes effect.
 */
const quit: () => void = createQuit();

function createQuit(): () => void {
    let hasQuit = false;

    return () => {
        if (hasQuit) {
            return;
        }

        hasQuit = true;
        const errors: unknown[] = [];

        const runCleanup = (cleanup: () => void): void => {
            try {
                cleanup();
            } catch (error) {
                errors.push(error);
            }
        };

        for (const callback of shutdownCallbacks) {
            runCleanup(callback);
        }

        runCleanup(stopKeepingAlive);

        runCleanup(() => {
            nativeQuit(getFieldHandles);
        });

        if (errors.length === 1) {
            throw errors[0];
        }

        if (errors.length > 1) {
            throw new AggregateError(errors, "GTKX shutdown failed");
        }
    };
}

/**
 * Registers a callback to run once when the process quits, before the native
 * runtime is torn down.
 *
 * @param callback Invoked during shutdown.
 */
const onExit = (callback: () => void): void => {
    shutdownCallbacks.push(callback);
};

export { onExit, quit };
