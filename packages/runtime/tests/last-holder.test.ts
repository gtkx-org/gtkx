import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { runloopBackends } from "./helpers/runloop-backends.js";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/last-holder.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

/** Runs the fixture without V8's memory reducer, which collects an idle program's garbage once after it starts. */
const runIdle = async (mode: string, env: NodeJS.ProcessEnv): Promise<string> => {
    const { stdout } = await run(process.execPath, ["--no-memory-reducer", "--import", loader, fixture, mode], {
        env,
        timeout: 60_000,
    });

    return stdout;
};

test.each(runloopBackends)(
    "an idle program closes the connections it ignored, whether or not it connected a handler, on the $name backend",
    async ({ env }) => {
        expect(await runIdle("ignored", env)).toBe("CLOSED");
    },
    70_000,
);

test("an idle program closes a D-Bus connection it refused on another thread", async () => {
    expect(await runIdle("refused", process.env)).toBe("CLOSED");
}, 70_000);
