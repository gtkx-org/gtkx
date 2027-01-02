import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const TSX_LOADER = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const fixturePath = (name: string): string => fileURLToPath(new URL(`../fixtures/${name}.ts`, import.meta.url));

const runFixture = async (name: string): Promise<string> => {
    const { stdout } = await promisify(execFile)(
        process.execPath,
        [...process.execArgv, "--import", TSX_LOADER, fixturePath(name)],
        { timeout: 30_000 },
    );

    return stdout;
};

describe("quit", () => {
    it("runs a registered class's dispose override with the objects its constructor created", async () => {
        expect(await runFixture("dispose-quit")).toBe("disposed with 0 items");
    });

    it("runs the overrides of instances native code holds with the objects their fields hold", async () => {
        const lines = (await runFixture("field-objects-quit")).trimEnd().split("\n");

        expect(lines.toSorted()).toEqual([
            "array true true",
            "cyclic",
            "direct true",
            "nested true",
            "registered true",
        ]);
    });

    it("runs the overrides of instances only JavaScript holds with the objects their fields hold", async () => {
        const lines = (await runFixture("unowned-fields-quit")).trimEnd().split("\n");
        expect(lines).toEqual(["alone of 3", "first-peer of 3", "second-peer of 3"]);
    });

    it("keeps an object that a callback gets from a native call after native code drops it", async () => {
        expect(await runFixture("returned-object-quit")).toBe("removed save");
    });

    it("disposes a widget once when its override gets the widget itself from a native call", async () => {
        expect(await runFixture("disposed-parent-quit")).toBe("disposed as parent: true\n");
    });
});
