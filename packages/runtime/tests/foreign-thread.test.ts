import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { collectOutput } from "./helpers/child-output.js";
import { runloopBackends } from "./helpers/runloop-backends.js";

const fixture = fileURLToPath(new URL("./fixtures/foreign-thread.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

test.for(runloopBackends)(
    "callbacks from other threads run on the main thread unless it stays blocked on the $name backend",
    async ({ env }, { signal: testSignal }) => {
        const child = spawn(process.execPath, ["--import", loader, fixture], {
            env,
            stdio: ["ignore", "pipe", "pipe"],
            signal: testSignal,
            killSignal: "SIGKILL",
        });

        const read = collectOutput(child);

        const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
            child.once("error", reject);
            child.once("close", (code, signal) => resolve({ code, signal }));
        });

        const output = read();
        expect(output).toContain("RAN 4\n");
        expect(output).toContain("THREW 4\n");
        expect(output).toContain("EOS\n");
        expect(output).toContain("THREAD RETURNED null\n");
        expect(output).toContain("RAN WHILE BLOCKED 0\n");
        expect(output).not.toMatch(/0x[0-9a-f]+/i);
        expect(exit).toEqual({ code: 0, signal: null });
    },
);
