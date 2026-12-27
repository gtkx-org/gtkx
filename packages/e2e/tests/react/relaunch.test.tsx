import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it, onTestFinished } from "vitest";

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI = fileURLToPath(new URL("../../../cli/bin/gtkx.js", import.meta.url));
const FIXTURE = "tests/fixtures/relaunch.tsx";
const OUTPUT = "out-tsc/relaunch";
const NODE_ARGS = ["--no-warnings"];
const APPLICATION_ARGS = ["--gapplication-service", "--profile", "work"];
const run = promisify(execFile);

const createAppImage = (): string => {
    const directory = mkdtempSync(join(tmpdir(), "gtkx-relaunch-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const path = join(directory, "Notes.AppImage");
    writeFileSync(path, `#!/bin/sh\nprintf 'image %s\\n' "$*"\n`);
    chmodSync(path, 0o755);

    return path;
};

const runFixture = async (env: NodeJS.ProcessEnv = {}): Promise<string[]> => {
    const { stdout } = await run(process.execPath, [...NODE_ARGS, `${OUTPUT}/bundle.mjs`, ...APPLICATION_ARGS], {
        cwd: PACKAGE_ROOT,
        env: { ...process.env, ...env },
    });

    return stdout.trimEnd().split("\n");
};

const parseLaunches = (lines: string[]): unknown[] => lines.map((line) => JSON.parse(line) as unknown);

beforeAll(async () => {
    await run(process.execPath, [CLI, "build", FIXTURE, "--out", OUTPUT], { cwd: PACKAGE_ROOT });
}, 120_000);

describe("relaunch", () => {
    it("starts a service again as an app with a window, in the same process", async () => {
        const [service, window, ...others] = parseLaunches(await runFixture());
        const { pid } = service as { pid: number };

        const launch = { pid, nodeArgs: NODE_ARGS, isPrimary: true };

        expect(service).toEqual({ ...launch, shown: "service", args: APPLICATION_ARGS });
        expect(window).toEqual({ ...launch, shown: "window", args: ["--profile", "work"] });
        expect(others).toEqual([]);
    });

    it("starts a service again without a window before the first render", async () => {
        const launches = parseLaunches(await runFixture({ GTKX_TEST_RELAUNCH_BEFORE_RENDER: "true" }));

        expect(launches).toMatchObject([{ shown: "service", args: APPLICATION_ARGS }]);
    });

    it("starts the image of an app that runs from an AppImage", async () => {
        const lines = await runFixture({ APPDIR: dirname(process.execPath), APPIMAGE: createAppImage() });

        expect(lines.slice(1)).toEqual(["image --profile work"]);
    });

    it("starts the app itself when only the program that launched it runs from an AppImage", async () => {
        const image = createAppImage();
        const launches = parseLaunches(await runFixture({ APPDIR: dirname(image), APPIMAGE: image }));

        expect(launches).toMatchObject([{ shown: "service" }, { shown: "window" }]);
    });
});
