import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test, vi } from "vitest";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/bootstrap.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const importBeforeWorker = async (signal: AbortSignal, target: string): Promise<unknown> => {
    const result = await run(process.execPath, ["--import", loader, fixture, target], { signal });

    return JSON.parse(result.stdout);
};

test("importing @gtkx/native leaves the main context available to the runtime thread", async ({ signal }) => {
    expect(await importBeforeWorker(signal, "@gtkx/native")).toEqual({ typeName: "gint" });
});

test.for(["@gtkx/runtime", "@gtkx/runtime/internal", "leaf"])(
    "importing %s initializes the runtime before module-level bindings execute",
    async (target, { signal }) => {
        expect(await importBeforeWorker(signal, target)).toHaveProperty("error");
    },
);

test("importing the runtime again after vi.resetModules() throws", async () => {
    vi.resetModules();

    await expect(import("@gtkx/runtime")).rejects.toThrow();
});
