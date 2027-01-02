import { resolveExecutable } from "@gtkx/utils";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { runloopBackends } from "../../../runtime/tests/helpers/runloop-backends.js";

const run = promisify(execFile);
const loader = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;
const fixtures = join(import.meta.dirname, "../fixtures");
const directory = mkdtempSync(join(tmpdir(), "gtkx-display-reader-"));
const library = join(directory, "libgtkx-display-reader.so");

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(fixtures, "display-reader.c"),
    "-o",
    library,
    ...execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gtk4-wayland"], { encoding: "utf8" })
        .trim()
        .split(/\s+/),
]);

afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
});

describe.each(runloopBackends)("the Wayland connection on the $name backend", ({ env }) => {
    it("keeps frames coming while another thread reads the same connection", async ({ signal }) => {
        const { stdout } = await run(
            process.execPath,
            [...process.execArgv, "--import", loader, join(fixtures, "display-reader.ts"), library],
            { env, signal },
        );

        expect(stdout).toBe("DREW EVERY FRAME\n");
    });

    it("leaves no threads behind for displays that close", async ({ signal }) => {
        const displays = 20;

        const { stdout } = await run(
            process.execPath,
            [...process.execArgv, "--import", loader, join(fixtures, "closed-displays.ts"), String(displays)],
            { env, signal },
        );

        expect(Number.parseInt(stdout, 10)).toBeLessThan(displays);
    });
});
