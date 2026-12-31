import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { runloopBackends } from "./helpers/runloop-backends.js";

const fixture = fileURLToPath(new URL("./fixtures/callback-errors.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

describe.each(runloopBackends)("on the $name backend", ({ env }) => {
    const runFixture = async (signal: AbortSignal, mode: string) => {
        const child = spawn(process.execPath, ["--import", loader, fixture, mode], {
            env,
            signal,
            killSignal: "SIGKILL",
            stdio: ["ignore", "pipe", "pipe"],
        });

        const exit = new Promise<number | NodeJS.Signals | null>((resolve, reject) => {
            child.once("error", reject);
            child.once("close", (code, killedBy) => resolve(code ?? killedBy));
        });

        const [output, errors] = await Promise.all([text(child.stdout), text(child.stderr)]);

        return { output, errors, exit: await exit };
    };

    test("an exception in a callback of a nested main loop ends the process when nothing listens for it", async ({
        signal,
    }) => {
        const { output, errors, exit } = await runFixture(signal, "unhandled");
        expect({ output, exit }).toEqual({ output: "throws\n", exit: 1 });
        expect(errors).toContain("the callback failed");
    });

    test("a nested main loop keeps calling back after an exception that a listener received", async ({ signal }) => {
        const { output, exit } = await runFixture(signal, "listener");
        expect({ output, exit }).toEqual({ output: "throws\nreported\nquits\nreturned\n", exit: 0 });
    });

    test("an exception is printed before the native call it waits for returns", async ({ signal }) => {
        const { errors, exit } = await runFixture(signal, "ended");
        expect(exit).toBe("SIGKILL");
        expect(errors).toContain("the callback failed");
    });
});
