import { resolveExecutable } from "@gtkx/utils";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

type FixtureRun = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };

const workspaceLoader = new URL("../../../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const runFixture = async (name: string, args: string[]): Promise<FixtureRun> => {
    const child = spawn(
        resolveExecutable("sh"),
        [
            "-c",
            'ulimit -c 0 && exec "$0" "$@"',
            process.execPath,
            "--import",
            workspaceLoader,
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

export { runFixture, workspaceLoader };
