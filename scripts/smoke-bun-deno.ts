/**
 * Runs a built GTKX app and `smoke-bun-deno-glib.ts` on Bun and Deno inside a private headless
 * display. On each runtime the GLib check must exit with status 0 on its own, and the app, started
 * from `dist/bundle.mjs` in the current directory, must open its window, exit with status 0 once
 * that window is closed and end on `SIGTERM`. The same app built with `gtkx.schema-source.config.ts`
 * into `schema-source/dist` must open its window too, and `src/asset-check.tsx`, built into
 * `asset-check/dist`, must report that GTK finds the application icon and the font it bundles.
 * Needs `bun` and `deno` on `PATH`.
 */
import { resolveExecutable } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

type Runtime = { name: string; executable: string; args: string[] };
type Exit = { code: number | null; signal: NodeJS.Signals | null };
type Run = { child: ChildProcess; exited: Promise<Exit>; output: () => string };

const GLIB_EVENTS = "idle,timeout,late idle\n";
const ASSETS_FOUND = '{"icon":true,"font":true}\n';
const WINDOW_TIMEOUT_MS = 30_000;
const EXIT_TIMEOUT_MS = 15_000;
const glibCheck = join(import.meta.dirname, "smoke-bun-deno-glib.ts");
const bundle = resolve("dist/bundle.mjs");
const schemaSourceDir = "schema-source/dist";
const schemaSourceBundle = resolve(schemaSourceDir, "bundle.mjs");
const assetCheckDir = "asset-check/dist";
const assetCheckBundle = resolve(assetCheckDir, "bundle.mjs");
const swaymsg = resolveExecutable("swaymsg");
const runtimes: Runtime[] = [
    { name: "Bun", executable: resolveExecutable("bun"), args: [] },
    { name: "Deno", executable: resolveExecutable("deno"), args: ["run", "--allow-all", "--node-modules-dir=manual"] },
];

const start = (runtime: Runtime, script: string): Run => {
    const child = spawn(runtime.executable, [...runtime.args, script], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const append = (chunk: Buffer): void => {
        output += chunk.toString();
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const exited = new Promise<Exit>((resolveExit) => {
        child.once("close", (code, signal) => resolveExit({ code, signal }));
    });
    return { child, exited, output: () => output };
};

const expectExit = async (run: Run, expected: Exit, what: string): Promise<void> => {
    const exit = await Promise.race([run.exited, delay(EXIT_TIMEOUT_MS, undefined, { ref: false })]);
    if (exit === undefined) {
        run.child.kill("SIGKILL");
        await run.exited;
        throw new Error(`${what} did not exit:\n${run.output()}`);
    }
    if (exit.code !== expected.code || exit.signal !== expected.signal) {
        throw new Error(
            `${what} exited with code ${String(exit.code)}, signal ${String(exit.signal)}:\n${run.output()}`,
        );
    }
};

const onWindow = (pid: number, command: string): boolean =>
    spawnSync(swaymsg, [`[pid=${String(pid)}] ${command}`], { stdio: "ignore" }).status === 0;

const waitForWindow = async (run: Run, what: string): Promise<number> => {
    const deadline = performance.now() + WINDOW_TIMEOUT_MS;
    const { pid } = run.child;
    while (
        pid !== undefined &&
        run.child.exitCode === null &&
        run.child.signalCode === null &&
        performance.now() < deadline
    ) {
        if (onWindow(pid, "focus")) {
            return pid;
        }
        await delay(100);
    }
    run.child.kill("SIGKILL");
    await run.exited;
    throw new Error(`${what} opened no window:\n${run.output()}`);
};

const smoke = async (runtime: Runtime): Promise<void> => {
    const glib = start(runtime, glibCheck);
    await expectExit(glib, { code: 0, signal: null }, `${runtime.name} GLib check`);
    if (!glib.output().endsWith(GLIB_EVENTS)) {
        throw new Error(`${runtime.name} GLib check dispatched out of order:\n${glib.output()}`);
    }
    process.stdout.write(`${runtime.name}: GLib sources dispatched, the check exited on its own\n`);

    const closed = start(runtime, bundle);
    onWindow(await waitForWindow(closed, `${runtime.name} app`), "kill");
    await expectExit(closed, { code: 0, signal: null }, `${runtime.name} app`);
    process.stdout.write(`${runtime.name}: the app opened its window and exited with status 0 once it closed\n`);

    const terminated = start(runtime, bundle);
    await waitForWindow(terminated, `${runtime.name} app`);
    terminated.child.kill("SIGTERM");
    await expectExit(terminated, { code: null, signal: "SIGTERM" }, `${runtime.name} app`);
    process.stdout.write(`${runtime.name}: the app ended on SIGTERM\n`);

    const sourced = start(runtime, schemaSourceBundle);
    const sourcedApp = `${runtime.name} app built with future.v3SettingsSchemaSource`;
    onWindow(await waitForWindow(sourced, sourcedApp), "kill");
    await expectExit(sourced, { code: 0, signal: null }, sourcedApp);
    process.stdout.write(`${sourcedApp}: it opened its window and exited with status 0 once it closed\n`);

    const assets = start(runtime, assetCheckBundle);
    const assetApp = `${runtime.name} asset check`;
    onWindow(await waitForWindow(assets, assetApp), "kill");
    await expectExit(assets, { code: 0, signal: null }, assetApp);
    if (!assets.output().includes(ASSETS_FOUND)) {
        throw new Error(`${assetApp} did not find the bundled icon and font:\n${assets.output()}`);
    }
    process.stdout.write(`${assetApp}: GTK found the bundled application icon and font\n`);
};

const build = (args: string[], what: string): void => {
    if (spawnSync(resolve("node_modules/.bin/gtkx"), ["build", ...args], { stdio: "inherit" }).status !== 0) {
        throw new Error(`The build ${what} failed`);
    }
};

build(["--config", "gtkx.schema-source.config.ts", "--out", schemaSourceDir], "with gtkx.schema-source.config.ts");
build(["--out", assetCheckDir, "src/asset-check.tsx"], "of src/asset-check.tsx");

const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({}));
try {
    const runtimeDir = process.env.XDG_RUNTIME_DIR;
    const socket = runtimeDir && readdirSync(runtimeDir).find((name) => name.startsWith("sway-ipc."));
    if (!runtimeDir || !socket) {
        throw new Error("The headless compositor has no IPC socket");
    }
    process.env.SWAYSOCK = join(runtimeDir, socket);
    for (const runtime of runtimes) {
        await smoke(runtime);
    }
} finally {
    stopDisplay();
}
