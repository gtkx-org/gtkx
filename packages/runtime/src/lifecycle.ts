import { stopKeepingAlive } from "./keep-alive.js";
import { quit as nativeQuit } from "./native.js";
import { getFieldHandles } from "./registry.js";

const shutdownCallbacks: (() => void)[] = [];
/**
 * Runs every registered exit callback, disposes the objects that only JavaScript
 * still references while their JavaScript vfuncs and signal handlers can still
 * run, and shuts down the native runtime. An instance of a registered class
 * keeps the objects its public fields hold, directly or in an array, set or
 * map, until it ends. What a callback throws meanwhile is thrown at the end,
 * several errors as one `AggregateError`. Safe to call more than once; only the
 * first call takes effect.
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
            errors.push(...nativeQuit(getFieldHandles));
        });

        if (errors.length === 1) {
            throw errors[0];
        }

        if (errors.length > 1) {
            throw new AggregateError(errors, "GTKX shutdown failed");
        }
    };
}

export { quit, shutdownCallbacks };
