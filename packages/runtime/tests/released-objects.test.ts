import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/released-objects.ts", import.meta.url));
const finalizedHandle = fileURLToPath(new URL("./fixtures/finalized-handle.ts", import.meta.url));
const quitDuringCall = fileURLToPath(new URL("./fixtures/quit-during-call.ts", import.meta.url));
const finalizeOverride = fileURLToPath(new URL("./fixtures/finalize-override.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

test("every use of an object released at exit throws, while quit runs teardown and after it returns", async ({
    signal,
}) => {
    const { stdout, stderr } = await run(process.execPath, ["--import", loader, fixture], { signal });
    const returned: unknown = JSON.parse(stdout);

    expect(returned).toEqual({ "during quit": [], "after quit": [] });
    expect(stderr).toBe("");
});

test("a handle whose object was finalized before quit throws, as does an object quit released", async ({ signal }) => {
    const { stdout } = await run(process.execPath, ["--expose-gc", "--import", loader, finalizedHandle], {
        signal,
    });

    expect(JSON.parse(stdout)).toEqual({ beforeQuit: "Error", afterQuit: "Error" });
});

test("an object released by quitting during a call on it lives until the call returns", async ({ signal }) => {
    const { stdout, stderr } = await run(process.execPath, ["--import", loader, quitDuringCall], { signal });

    expect(JSON.parse(stdout)).toEqual({ duringCall: true, afterCall: false });
    expect(stderr).toBe("");
});

test("a finalize override that runs while quitting calls native functions with its instance", async ({ signal }) => {
    const { stdout, stderr } = await run(process.execPath, ["--import", loader, finalizeOverride], { signal });

    expect(JSON.parse(stdout)).toEqual({
        unowned: "GtkxRuntimeFinalizeRecorder",
        owned: "GtkxRuntimeFinalizeRecorder",
    });
    expect(stderr).toBe("");
});
