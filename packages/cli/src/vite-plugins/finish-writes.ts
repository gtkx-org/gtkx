import type { Plugin } from "vite";
import { stopBeforeExit } from "../internal/exit-on-signal.js";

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
