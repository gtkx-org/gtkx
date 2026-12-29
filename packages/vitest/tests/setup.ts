import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const runtimeRoot = mkdtempSync(join(tmpdir(), "gtkx-vitest-tests-"));

process.env.TMPDIR = runtimeRoot;

afterAll(() => {
    rmSync(runtimeRoot, { recursive: true, force: true });
});
