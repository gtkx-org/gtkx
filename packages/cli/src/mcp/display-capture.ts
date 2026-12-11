import { type ExternalTool, missingToolLines, tryResolveExecutable } from "@gtkx/utils";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const GRIM: ExternalTool = { command: "grim", purpose: "captures the headless display" };

/** Captures every output of the Wayland display this process draws on, as its compositor composed them, as a PNG. */
const captureDisplay = async (): Promise<Buffer> => {
    const grim = tryResolveExecutable(GRIM.command);

    if (grim === undefined) {
        throw new Error(["Capturing the display needs this tool:", "", ...missingToolLines([GRIM])].join("\n"));
    }

    const { stdout } = await promisify(execFile)(grim, ["-"], {
        encoding: "buffer",
        maxBuffer: Number.POSITIVE_INFINITY,
    });

    return stdout;
};

export { captureDisplay };
