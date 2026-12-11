import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

type Output = { rect: { width: number; height: number } };

const compositorSocket = (): string => {
    const runtimeDir = process.env.XDG_RUNTIME_DIR ?? "";
    const socket = readdirSync(runtimeDir).find((name) => name.startsWith("sway-ipc."));

    if (socket === undefined) {
        throw new Error(`The headless compositor has no IPC socket in ${runtimeDir}`);
    }

    return join(runtimeDir, socket);
};

const swaymsg = (args: string[]): string =>
    execFileSync(resolveExecutable("swaymsg"), ["-s", compositorSocket(), ...args], { encoding: "utf8" });

/** The size of the headless compositor's output, at whose centre test windows float. */
const outputSize = (): Output["rect"] => {
    const [output] = JSON.parse(swaymsg(["-t", "get_outputs"])) as Output[];

    if (output === undefined) {
        throw new Error("The headless compositor has no output");
    }

    return output.rect;
};

/**
 * Moves the headless compositor's pointer to an offset from the centre of its output, where test windows float, so
 * the window under it receives real pointer events.
 */
const movePointer = (dx: number, dy: number): void => {
    const { width, height } = outputSize();
    swaymsg(["seat", "-", "cursor", "set", String(width / 2 + dx), String(height / 2 + dy)]);
};

export { movePointer, outputSize };
