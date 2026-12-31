import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/quit-errors.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const runFixture = async (signal: AbortSignal, ...args: string[]) => {
    const child = spawn(process.execPath, ["--import", loader, fixture, ...args], {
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

test("the exception that ends the process is reported when overrides throw as it quits", async ({ signal }) => {
    const { output, errors, exit } = await runFixture(signal, "uncaught");
    expect({ output, exit }).toEqual({ output: "disposed\ndisposed\n", exit: 1 });
    expect(errors).toContain("the application failed");
    expect(errors).toContain("the override failed");
});

test("quit releases every object before it throws what overrides threw", async ({ signal }) => {
    const { output, exit } = await runFixture(signal);
    expect({ output, exit }).toEqual({ output: "disposed\ndisposed\nquit threw\n", exit: 0 });
});
