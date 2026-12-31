import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI = fileURLToPath(new URL("../../../cli/bin/gtkx.js", import.meta.url));
const EXIT_FIXTURE = "tests/fixtures/layout-slot-exit.tsx";
const EXIT_OUTPUT = "out-tsc/layout-slot-exit";
const run = promisify(execFile);

it("exits without a warning after a layout slot is removed", { timeout: 120_000 }, async () => {
    await run(process.execPath, [CLI, "build", EXIT_FIXTURE, "--out", EXIT_OUTPUT], { cwd: PACKAGE_ROOT });
    const { stdout, stderr } = await run(process.execPath, [`${EXIT_OUTPUT}/bundle.mjs`], { cwd: PACKAGE_ROOT });
    expect(stdout).toBe("slot removed\n");
    expect(stderr).not.toMatch(/CRITICAL|WARNING/);
});
