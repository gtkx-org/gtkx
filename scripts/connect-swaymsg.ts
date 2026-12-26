import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Connects `swaymsg` to the compositor of the headless display that this process has started.
 */
const connectSwaymsg = (): void => {
    const runtimeDir = process.env.XDG_RUNTIME_DIR;
    const socket = runtimeDir && readdirSync(runtimeDir).find((name) => name.startsWith("sway-ipc."));
    if (!runtimeDir || !socket) {
        throw new Error("The headless compositor has no IPC socket");
    }
    process.env.SWAYSOCK = join(runtimeDir, socket);
};

export { connectSwaymsg };
