import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI = fileURLToPath(new URL("../../../cli/bin/gtkx.js", import.meta.url));
const KEYS_FIXTURE = "tests/fixtures/repeated-list-keys.tsx";
const KEYS_OUTPUT = "out-tsc/repeated-list-keys";
const run = promisify(execFile);

it("shows two items with the same key in rows of their own in a production build", { timeout: 120_000 }, async () => {
    await run(process.execPath, [CLI, "build", KEYS_FIXTURE, "--out", KEYS_OUTPUT], { cwd: PACKAGE_ROOT });
    const { stdout, stderr } = await run(process.execPath, [`${KEYS_OUTPUT}/bundle.mjs`], { cwd: PACKAGE_ROOT });
    expect(stdout).toBe("3 items\n1 item\n");
    expect(stderr).not.toMatch(/CRITICAL|WARNING/);
});
