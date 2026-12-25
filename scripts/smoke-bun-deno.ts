/**
 * Runs a built GTKX app and `smoke-bun-deno-glib.ts` on Bun and Deno inside a private headless
 * display. On each runtime the GLib check must exit with status 0 on its own, and the app, started
 * from `dist/bundle.mjs` in the current directory, must open its window, exit with status 0 once
 * that window is closed and end on `SIGTERM`. The same app built with
 * `gtkx.untouched-environment.config.ts` into `untouched-environment/dist` must open its window too,
 * and so must the one built with `gtkx.glitter.config.ts` into `glitter/dist`, on the GTK and
 * libadwaita in that folder.
 * `src/asset-check.tsx`, built into `asset-check/dist` and, with that config, into
 * `untouched-environment/asset-check/dist`, must report that GTK finds the application icon and the
 * font it bundles. `src/fork-check.ts`, built into `fork-check/dist`, must exit with status 0 after
 * printing the reply of the child it forks, whose entry the build emitted and which imports GTKX
 * itself. `src/relaunch-check.tsx`, built into `relaunch-check/dist`, must open its window again after
 * it calls `relaunch`. On Bun, `smoke-bun-arrays.ts` must find a new array in JavaScriptCore's fast
 * storage once wrappers can be collected. On Deno, which runs no collection while a program is idle,
 * the runtime suite's `last-holder.ts`, built into `last-holder/dist`, must see the connections it
 * ignored close. Needs `bun` and `deno` on `PATH`.
 */
import { resolveExecutable } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connectSwaymsg } from "./connect-swaymsg.ts";

type Runtime = { name: string; executable: string; args: string[] };
type Exit = { code: number | null; signal: NodeJS.Signals | null };
type Run = { child: ChildProcess; exited: Promise<Exit>; output: () => string };

const GLIB_EVENTS =
    "idle,microtask,chained microtask,next idle,log writer,timeout,late idle,idle behind redraw,redraw on busy turns\n";
const ASSETS_FOUND = '{"icon":true,"font":true}\n';
const FORKED_REPLY = '"beach.png"\n';
const LAUNCHES = "launched\nrelaunched\n";
const FAST_ARRAY = "CopyOnWriteArrayWithInt32";
const CONNECTIONS_CLOSED = "CLOSED";
const WINDOW_TIMEOUT_MS = 30_000;
const EXIT_TIMEOUT_MS = 15_000;
const glibCheck = join(import.meta.dirname, "smoke-bun-deno-glib.ts");
const arrayCheck = join(import.meta.dirname, "smoke-bun-arrays.ts");
const lastHolderCheck = join(import.meta.dirname, "../packages/runtime/tests/fixtures/last-holder.ts");
const bundle = resolve("dist/bundle.mjs");
const UNTOUCHED_CONFIG = "gtkx.untouched-environment.config.ts";
const UNTOUCHED_FLAG = "future.v3UntouchedEnvironment";
const untouchedDir = "untouched-environment/dist";
const GLITTER_CONFIG = "gtkx.glitter.config.ts";
const GLITTER_FLAG = "future.v3UseGlitter";
const glitterDir = "glitter/dist";
const glitterLibraries = ["libgtk-4.so.1", "libadwaita-1.so.0"].map((library) =>
    resolve(glitterDir, "glitter/lib", library),
);
const assetCheckDir = "asset-check/dist";
const untouchedAssetCheckDir = "untouched-environment/asset-check/dist";
const forkCheckDir = "fork-check/dist";
const lastHolderDir = "last-holder/dist";
const relaunchCheckDir = "relaunch-check/dist";
const swaymsg = resolveExecutable("swaymsg");
const runtimes: Runtime[] = [
    { name: "Bun", executable: resolveExecutable("bun"), args: [] },
    { name: "Deno", executable: resolveExecutable("deno"), args: ["run", "--allow-all", "--node-modules-dir=manual"] },
];

const start = (runtime: Runtime, script: string, ...args: string[]): Run => {
    const child = spawn(runtime.executable, [...runtime.args, script, ...args], { stdio: ["ignore", "pipe", "pipe"] });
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

const checkAssets = async (runtime: Runtime, dir: string, what: string): Promise<void> => {
    const assets = start(runtime, resolve(dir, "bundle.mjs"));
    onWindow(await waitForWindow(assets, what), "kill");
    await expectExit(assets, { code: 0, signal: null }, what);
    if (!assets.output().includes(ASSETS_FOUND)) {
        throw new Error(`${what} did not find the bundled icon and font:\n${assets.output()}`);
    }
    process.stdout.write(`${what}: GTK found the bundled application icon and font\n`);
};

const smoke = async (runtime: Runtime): Promise<void> => {
    const glib = start(runtime, glibCheck);
    await expectExit(glib, { code: 0, signal: null }, `${runtime.name} GLib check`);
    if (!glib.output().endsWith(GLIB_EVENTS)) {
        throw new Error(`${runtime.name} GLib check dispatched out of order:\n${glib.output()}`);
    }
    process.stdout.write(`${runtime.name}: GLib sources dispatched, the check exited on its own\n`);

    if (runtime.name === "Bun") {
        const arrays = start(runtime, arrayCheck);
        await expectExit(arrays, { code: 0, signal: null }, "Bun array check");
        if (!arrays.output().includes(FAST_ARRAY)) {
            throw new Error(`Bun stored a new array slowly once wrappers could be collected:\n${arrays.output()}`);
        }
        process.stdout.write("Bun: arrays kept their fast storage once wrappers could be collected\n");
    } else {
        const lastHolder = start(runtime, resolve(lastHolderDir, "bundle.mjs"), "ignored");
        await expectExit(lastHolder, { code: 0, signal: null }, "Deno last holder check");
        if (!lastHolder.output().endsWith(CONNECTIONS_CLOSED)) {
            throw new Error(`Deno kept the connections nothing holds open:\n${lastHolder.output()}`);
        }
        process.stdout.write("Deno: the connections nothing held closed while the program was idle\n");
    }

    const closed = start(runtime, bundle);
    onWindow(await waitForWindow(closed, `${runtime.name} app`), "kill");
    await expectExit(closed, { code: 0, signal: null }, `${runtime.name} app`);
    process.stdout.write(`${runtime.name}: the app opened its window and exited with status 0 once it closed\n`);

    const terminated = start(runtime, bundle);
    await waitForWindow(terminated, `${runtime.name} app`);
    terminated.child.kill("SIGTERM");
    await expectExit(terminated, { code: null, signal: "SIGTERM" }, `${runtime.name} app`);
    process.stdout.write(`${runtime.name}: the app ended on SIGTERM\n`);

    const untouched = start(runtime, resolve(untouchedDir, "bundle.mjs"));
    const untouchedApp = `${runtime.name} app built with ${UNTOUCHED_FLAG}`;
    onWindow(await waitForWindow(untouched, untouchedApp), "kill");
    await expectExit(untouched, { code: 0, signal: null }, untouchedApp);
    process.stdout.write(`${untouchedApp}: it opened its window and exited with status 0 once it closed\n`);

    const glitter = start(runtime, resolve(glitterDir, "bundle.mjs"));
    const glitterApp = `${runtime.name} app built with ${GLITTER_FLAG}`;
    const glitterPid = await waitForWindow(glitter, glitterApp);
    const maps = readFileSync(`/proc/${String(glitterPid)}/maps`, "utf8");
    onWindow(glitterPid, "kill");
    await expectExit(glitter, { code: 0, signal: null }, glitterApp);
    if (!glitterLibraries.every((library) => maps.includes(library))) {
        throw new Error(`${glitterApp} did not load the GTK and libadwaita beside its bundle:\n${maps}`);
    }
    process.stdout.write(`${glitterApp}: it opened its window on the GTK and libadwaita beside its bundle\n`);

    await checkAssets(runtime, assetCheckDir, `${runtime.name} asset check`);
    await checkAssets(runtime, untouchedAssetCheckDir, `${runtime.name} asset check built with ${UNTOUCHED_FLAG}`);

    const forked = start(runtime, resolve(forkCheckDir, "bundle.mjs"));
    await expectExit(forked, { code: 0, signal: null }, `${runtime.name} fork check`);
    if (!forked.output().endsWith(FORKED_REPLY)) {
        throw new Error(`${runtime.name} fork check got no reply from its child:\n${forked.output()}`);
    }
    process.stdout.write(`${runtime.name}: a bundled child process imported GTKX and replied\n`);

    const relaunched = start(runtime, resolve(relaunchCheckDir, "bundle.mjs"));
    await expectExit(relaunched, { code: 0, signal: null }, `${runtime.name} relaunch check`);
    if (!relaunched.output().endsWith(LAUNCHES)) {
        throw new Error(`${runtime.name} relaunch check did not start again:\n${relaunched.output()}`);
    }
    process.stdout.write(`${runtime.name}: an app that relaunched opened its window again\n`);
};

const build = (args: string[], what: string): void => {
    if (spawnSync(resolve("node_modules/.bin/gtkx"), ["build", ...args], { stdio: "inherit" }).status !== 0) {
        throw new Error(`The build ${what} failed`);
    }
};

build(["--config", UNTOUCHED_CONFIG, "--out", untouchedDir], `with ${UNTOUCHED_CONFIG}`);
build(["--config", GLITTER_CONFIG, "--out", glitterDir], `with ${GLITTER_CONFIG}`);
build(["--out", assetCheckDir, "src/asset-check.tsx"], "of src/asset-check.tsx");
build(
    ["--config", UNTOUCHED_CONFIG, "--out", untouchedAssetCheckDir, "src/asset-check.tsx"],
    `of src/asset-check.tsx with ${UNTOUCHED_CONFIG}`,
);
build(["--out", forkCheckDir, "src/fork-check.ts"], "of src/fork-check.ts");
build(["--out", lastHolderDir, lastHolderCheck], "of last-holder.ts");
build(["--out", relaunchCheckDir, "src/relaunch-check.tsx"], "of src/relaunch-check.tsx");

const stopDisplay = await startHeadlessDisplay(resolveHeadlessOptions({}));
try {
    connectSwaymsg();
    for (const runtime of runtimes) {
        await smoke(runtime);
    }
} finally {
    stopDisplay();
}
