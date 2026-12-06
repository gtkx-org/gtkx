import { execFile } from "node:child_process";
import { cpSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, test, vi } from "vitest";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/bootstrap.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const importBeforeWorker = async (target: string): Promise<unknown> => {
    const result = await run(process.execPath, ["--import", loader, fixture, target], { timeout: 10_000 });

    return JSON.parse(result.stdout);
};

test("importing @gtkx/native leaves the main context available to the runtime thread", async () => {
    expect(await importBeforeWorker("@gtkx/native")).toEqual({ typeName: "gint" });
});

test.each(["@gtkx/runtime", "@gtkx/runtime/internal", "leaf"])(
    "importing %s initializes the runtime before module-level bindings execute",
    async (target) => {
        expect(await importBeforeWorker(target)).toHaveProperty(
            "error",
            expect.stringContaining(
                "GTKX is already running on another thread, and only the thread that started it can use it.",
            ),
        );
    },
);

test("importing the runtime again after vi.resetModules() throws", async () => {
    vi.resetModules();

    await expect(import("@gtkx/runtime")).rejects.toThrow();
});

test("importing a second copy of the runtime names both copies", async () => {
    const original = fileURLToPath(new URL("..", import.meta.url));
    using copy = mkdtempDisposableSync(join(tmpdir(), "gtkx-runtime-copy-"));
    cpSync(join(original, "src"), join(copy.path, "src"), { recursive: true });
    cpSync(join(original, "package.json"), join(copy.path, "package.json"));
    const imported = import(pathToFileURL(join(copy.path, "src/index.ts")).href);

    await expect(imported).rejects.toThrow(copy.path);
    await expect(imported).rejects.toThrow(original.slice(0, -1));
});
