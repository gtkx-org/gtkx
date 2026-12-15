import { resolveExecutable } from "@gtkx/utils";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/** How a fixture process ended, and what it wrote. */
type FixtureRun = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };

const loader = new URL("../../../../../scripts/register-workspace-loader.ts", import.meta.url).href;

/**
 * Runs the script `name` from the fixtures directory with `args` in a process of its own, which dumps no core and
 * inherits no `DISPLAY` or `PULSE_SERVER`, and resolves with how it ended and what it wrote.
 */
const runFixture = async (name: string, args: string[]): Promise<FixtureRun> => {
    const child = spawn(
        resolveExecutable("sh"),
        [
            "-c",
            'ulimit -c 0 && exec "$0" "$@"',
            process.execPath,
            "--import",
            loader,
            fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)),
            ...args,
        ],
        {
            env: Object.fromEntries(
                Object.entries(process.env).filter(
                    ([variable]) => variable !== "DISPLAY" && variable !== "PULSE_SERVER",
                ),
            ),
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 60_000,
            killSignal: "SIGKILL",
        },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
    });

    return new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
    });
};

export { runFixture };
