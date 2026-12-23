import type { Plugin } from "vite";
import { stopBeforeExit } from "../internal/exit-on-signal.js";

/**
 * Lets Rolldown finish writing the bundle before a signal ends the process: it writes from its own threads, which
 * would add files to the output directory while the interrupted command restores it.
 */
const gtkxFinishWrites = (): Plugin => {
    let finish = (): void => undefined;

    return {
        name: "gtkx:finish-writes",
        generateBundle: {
            order: "post",
            handler() {
                const { promise, resolve } = Promise.withResolvers<void>();
                const release = stopBeforeExit(() => promise);

                finish = () => {
                    release();
                    resolve();
                };
            },
        },
        writeBundle: {
            order: "pre",
            handler() {
                finish();
            },
        },
    };
};

export { gtkxFinishWrites };
