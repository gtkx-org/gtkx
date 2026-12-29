import { resolveGlitterDirs } from "@gtkx/config/internal";
import { type ProcessIdentity, readProcessIdentity, resolveExecutable } from "@gtkx/utils";
import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVitest, resolveConfig } from "vitest/node";
import {
    findStaleHeadlessDisplays,
    reapStaleHeadlessDisplays,
    resolveHeadlessOptions,
    startHeadlessDisplay,
} from "../src/headless.js";

const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const pluginPath = join(workspace, "packages/vitest/dist/index.js");
const COMPOSITOR_FAILURE = "sway: unable to create the IPC socket";
const BUS_FAILURE = "dbus-daemon: out of memory";

const writePathWithoutSway = (directory: string): string => {
    const bin = join(directory, "bin");
    mkdirSync(bin);
    symlinkSync(resolveExecutable("dbus-daemon"), join(bin, "dbus-daemon"));

    return bin;
};

const writeDelayedCompositor = (directory: string): void => {
    const sway = resolveExecutable("sway");

    writeFileSync(
        join(directory, "sway"),
        `#!/usr/bin/env python3
import os
import socket
import sys
import time

path = os.path.join(os.environ["XDG_RUNTIME_DIR"], "wayland-1")
with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
    listener.bind(path)
    time.sleep(0.5)
os.unlink(path)
os.execv(${JSON.stringify(sway)}, ["sway", *sys.argv[1:]])
`,
        { mode: 0o755 },
    );
};

const writeExitingCompositor = (directory: string): void => {
    writeFileSync(
        join(directory, "sway"),
        `#!/usr/bin/env python3
import os
import socket
import sys

listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
listener.bind(os.path.join(os.environ["XDG_RUNTIME_DIR"], "wayland-1"))
listener.listen()
while not listener.accept()[0].recv(1):
    pass
sys.stderr.write(${JSON.stringify(`${COMPOSITOR_FAILURE}\n`)})
sys.exit(3)
`,
        { mode: 0o755 },
    );
};

const writeExitingBus = (directory: string): void => {
    writeFileSync(
        join(directory, "dbus-daemon"),
        `#!/usr/bin/env python3
import re
import socket
import sys

with open(sys.argv[1].split("=", 1)[1]) as config:
    path = re.search(r"unix:path=([^<]+)", config.read()).group(1)
listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
listener.bind(path)
listener.listen()
while not listener.accept()[0].recv(1):
    pass
sys.stderr.write(${JSON.stringify(`${BUS_FAILURE}\n`)})
sys.exit(4)
`,
        { mode: 0o755 },
    );
};

const probe = (name: string) => `import { test, expect } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
test("isolated ${name}", async () => {
    const root = process.env.XDG_RUNTIME_DIR;
    expect(existsSync(join(root, process.env.WAYLAND_DISPLAY))).toBe(true);
    expect(process.env.DBUS_SESSION_BUS_ADDRESS).toContain(root);
    const workerSource = 'import { parentPort } from "node:worker_threads"; parentPort.postMessage(process.env.XDG_RUNTIME_DIR);';
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(workerSource)));
    const inherited = await new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); });
    expect(inherited).toBe(root);
    await worker.terminate();
    writeFileSync(new URL("./${name}.json", import.meta.url), JSON.stringify({ root }));
});`;

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("headless Vitest integration", () => {
    it("runs independent workers and tears down their displays after the run", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-test-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.vitest", codegen: false };',
        );

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx({ size: "640x480" })], test: { include: ["*.test.mjs"] } };`,
        );

        for (const name of ["first", "second"]) {
            writeFileSync(join(directory.path, `${name}.test.mjs`), probe(name));
        }

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        const roots: string[] = [];

        try {
            const results = await runner.start();
            expect(results.testModules).toHaveLength(2);
            expect(results.unhandledErrors).toEqual([]);
            expect(results.testModules.map((module) => module.state())).toEqual(["passed", "passed"]);

            for (const name of ["first", "second"]) {
                const report = JSON.parse(readFileSync(join(directory.path, `${name}.json`), "utf8")) as {
                    root: string;
                };

                roots.push(report.root);
            }

            expect(new Set(roots).size).toBe(2);
        } finally {
            await runner.close();
        }

        for (const root of roots) {
            await expect.poll(() => existsSync(root)).toBe(false);
        }
    });

    it("runs the test files of inline projects on private displays", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-projects-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default {
                plugins: [gtkx()],
                test: {
                    projects: [
                        { test: { name: "first", include: ["first.test.mjs"] } },
                        { extends: true, test: { name: "second", include: ["second.test.mjs"] } },
                    ],
                },
            };`,
        );

        for (const name of ["first", "second"]) {
            writeFileSync(join(directory.path, `${name}.test.mjs`), probe(name));
        }

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed", "passed"]);
        } finally {
            await runner.close();
        }
    });

    it("rejects inline projects that share the server of a nested configuration using it", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-nested-"));
        mkdirSync(join(directory.path, "app"));
        writeFileSync(join(directory.path, "vitest.config.mjs"), 'export default { test: { projects: ["app"] } };');

        writeFileSync(
            join(directory.path, "app/vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { projects: [{ test: { name: "app" } }] } };`,
        );

        await expect(
            createVitest({
                root: directory.path,
                config: join(directory.path, "vitest.config.mjs"),
                watch: false,
                reporters: [],
            }),
        ).rejects.toThrow();
    });

    it("lets test.env replace GTK's defaults but not the variables of the private display", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-env-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default {
                plugins: [gtkx()],
                test: {
                    include: ["*.test.mjs"],
                    env: {
                        GSK_RENDERER: "gl",
                        GDK_DEBUG: "portals",
                        WAYLAND_DISPLAY: "wayland-9",
                        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/0/bus",
                    },
                },
            };`,
        );

        writeFileSync(
            join(directory.path, "env.test.mjs"),
            `import { test } from "vitest";
            import { existsSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            test("reports its environment", () => {
                const { GSK_RENDERER, GDK_DEBUG, WAYLAND_DISPLAY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS } = process.env;
                const report = {
                    GSK_RENDERER,
                    GDK_DEBUG,
                    XDG_RUNTIME_DIR,
                    display: existsSync(join(XDG_RUNTIME_DIR, WAYLAND_DISPLAY)),
                    bus: DBUS_SESSION_BUS_ADDRESS === "unix:path=" + join(XDG_RUNTIME_DIR, "bus"),
                };
                writeFileSync(new URL("./env.json", import.meta.url), JSON.stringify(report));
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }

        const report = JSON.parse(readFileSync(join(directory.path, "env.json"), "utf8")) as Record<string, unknown>;
        expect(report).toMatchObject({ GSK_RENDERER: "gl", GDK_DEBUG: "portals", display: true, bus: true });
        expect(report["XDG_RUNTIME_DIR"]).toMatch(/[/]gtkx-xdg-[A-Za-z0-9]{6}$/);
    });

    it("gives the text and path of a stylesheet imported with a query", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-css-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"] } };`,
        );

        writeFileSync(join(directory.path, "theme.css"), ".theme { color: red; }");

        writeFileSync(
            join(directory.path, "theme.test.mjs"),
            `import { expect, test } from "vitest";
            import inline from "./theme.css?inline";
            import raw from "./theme.css?raw";
            import url from "./theme.css?url";
            test("imports the stylesheet", () => {
                expect([raw, inline]).toEqual([".theme { color: red; }", ".theme { color: red; }"]);
                expect(url).toContain("theme.css");
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }
    });

    it("loads the installed Glitter into the workers and forked children of a package", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-glitter-"));
        mkdirSync(join(directory.path, "node_modules/@gtkx"), { recursive: true });

        for (const name of ["vitest", "@gtkx/glitter"]) {
            symlinkSync(join(workspace, "node_modules", name), join(directory.path, "node_modules", name), "dir");
        }

        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            `export default {
                codegen: false,
                libraries: ["Speller-1.0"],
                girPath: ["gir"],
                glitter: true,
            };`,
        );

        mkdirSync(join(directory.path, "gir"));

        writeFileSync(
            join(directory.path, "gir/Speller-1.0.gir"),
            `<?xml version="1.0"?>
             <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0">
               <include name="GtkSource" version="5"/>
               <namespace name="Speller" version="1.0"/>
             </repository>`,
        );

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"] } };`,
        );

        writeFileSync(
            join(directory.path, "libraries.mjs"),
            `import { readFileSync } from "node:fs";
            const maps = readFileSync("/proc/self/maps", "utf8");
            export const libraries = [...new Set(maps.match(/\\/\\S*lib(?:gtk-4|adwaita-1|gtksourceview-5)\\.so\\S*/g))].sort();`,
        );

        writeFileSync(
            join(directory.path, "child.mjs"),
            'import { libraries } from "./libraries.mjs"; process.send(libraries);',
        );

        writeFileSync(
            join(directory.path, "libraries.test.mjs"),
            `import { test } from "vitest";
            import { fork } from "node:child_process";
            import { once } from "node:events";
            import { writeFileSync } from "node:fs";
            import { libraries } from "./libraries.mjs";
            test("reports its libraries", async () => {
                const [child] = await once(fork(new URL("./child.mjs", import.meta.url)), "message");
                writeFileSync(new URL("./libraries.json", import.meta.url), JSON.stringify({ worker: libraries, child }));
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }

        const config = { glitter: true, libraries: ["GtkSource-5"] };
        const [glitter = ""] = await resolveGlitterDirs(config, directory.path, process.arch);

        const libraries = ["libadwaita-1.so.0", "libgtk-4.so.1", "libgtksourceview-5.so.0"].map((name) =>
            join(realpathSync(glitter), "lib", name),
        );

        expect(JSON.parse(readFileSync(join(directory.path, "libraries.json"), "utf8"))).toEqual({
            worker: libraries,
            child: libraries,
        });
    });

    it("lets workers cancelled by bail exit through their exit handlers", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-bail-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.vitest", codegen: false };',
        );

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"], bail: 1, maxWorkers: 2 } };`,
        );

        const names = ["first", "second"];

        for (const name of names) {
            writeFileSync(
                join(directory.path, `${name}.test.mjs`),
                `import { test } from "vitest";
                import { writeFileSync } from "node:fs";
                writeFileSync(new URL("./${name}.started", import.meta.url), "");
                process.on("exit", () => writeFileSync(new URL("./${name}.exited", import.meta.url), ""));
                test("fails", () => { throw new Error("expected failure"); });`,
            );
        }

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            await runner.start();
        } finally {
            await runner.close();
        }

        const started = names.filter((name) => existsSync(join(directory.path, `${name}.started`)));
        expect(started).not.toEqual([]);

        for (const name of started) {
            await expect.poll(() => existsSync(join(directory.path, `${name}.exited`))).toBe(true);
        }
    });

    it("tears down the display of a worker that Vitest kills while it exits", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-killed-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.vitest", codegen: false };',
        );

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"] } };`,
        );

        writeFileSync(
            join(directory.path, "hangs.test.mjs"),
            `import { test } from "vitest";
            import { writeFileSync } from "node:fs";
            const hang = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
            process.prependListener("SIGTERM", hang);
            process.prependListener("exit", hang);
            test("reports its runtime", () => {
                writeFileSync(new URL("./runtime", import.meta.url), process.env.XDG_RUNTIME_DIR);
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            await runner.start();
        } finally {
            await runner.close();
        }

        expect(existsSync(readFileSync(join(directory.path, "runtime"), "utf8"))).toBe(false);
    });

    it("tears down a worker's display and leaves a crashed worker's to recovery when test.env sets TMPDIR", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-tmpdir-"));
        const workerTemp = join(directory.path, "tmp");
        mkdirSync(workerTemp);
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "gtkx.config.ts"),
            'export default { applicationId: "org.gtkx.vitest", codegen: false };',
        );

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"], env: { TMPDIR: ${JSON.stringify(workerTemp)} } } };`,
        );

        const reportDisplay = (name: string, pids: string) =>
            `writeFileSync(new URL("./${name}.json", import.meta.url), JSON.stringify({ runtimeDir: process.env.XDG_RUNTIME_DIR, processes: ${pids}.map(readProcessIdentity) }));`;

        const fixtureImports = `import { test } from "vitest";
            import { spawn } from "node:child_process";
            import { readFileSync, writeFileSync } from "node:fs";
            import { readProcessIdentity } from ${JSON.stringify(join(workspace, "packages/utils/dist/index.js"))};`;

        writeFileSync(
            join(directory.path, "exits.test.mjs"),
            `${fixtureImports}
            test("leaves a process in its runtime", () => {
                const child = spawn(process.execPath, ["--eval", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
                ${reportDisplay("exits", "[child.pid]")}
            });`,
        );

        writeFileSync(
            join(directory.path, "crashes.test.mjs"),
            `${fixtureImports}
            test("dies from a signal", () => {
                const children = readFileSync("/proc/" + process.pid + "/task/" + process.pid + "/children", "utf8");
                ${reportDisplay("crashes", 'children.trim().split(" ").map(Number)')}
                process.kill(process.pid, "SIGKILL");
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            await runner.start();
        } finally {
            await runner.close();
        }

        const [exited, crashed] = ["exits", "crashes"].map(
            (name) =>
                JSON.parse(readFileSync(join(directory.path, `${name}.json`), "utf8")) as {
                    runtimeDir: string;
                    processes: ProcessIdentity[];
                },
        );

        if (exited === undefined || crashed === undefined) {
            throw new Error("Missing worker reports");
        }

        const isRunning = (identity: ProcessIdentity) =>
            readProcessIdentity(identity.pid)?.startTime === identity.startTime;

        try {
            expect(crashed.processes).toHaveLength(2);
            await expect.poll(() => exited.processes.some(isRunning)).toBe(false);
            await expect.poll(() => existsSync(exited.runtimeDir)).toBe(false);
            const earlier = new Date(Date.now() - 10_000);
            utimesSync(crashed.runtimeDir, earlier, earlier);
            const candidates = findStaleHeadlessDisplays().filter((entry) => entry.runtimeDir === crashed.runtimeDir);
            expect(candidates).toHaveLength(1);
            expect(reapStaleHeadlessDisplays(candidates)).toEqual([crashed.runtimeDir]);
            await expect.poll(() => crashed.processes.some(isRunning)).toBe(false);
            expect(readdirSync(workerTemp)).toEqual([]);
        } finally {
            for (const { runtimeDir, processes } of [exited, crashed]) {
                for (const identity of processes.filter(isRunning)) {
                    process.kill(identity.pid, "SIGKILL");
                }

                rmSync(runtimeDir, { recursive: true, force: true });
            }
        }
    });

    it("runs the processes and threads a test starts on its display and bus, and stops them with it", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-children-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"] } };`,
        );

        writeFileSync(
            join(directory.path, "display.mjs"),
            `const { WAYLAND_DISPLAY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS } = process.env;
            const display = { WAYLAND_DISPLAY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS };
            if (process.send === undefined) process.stdout.write(JSON.stringify(display));
            else {
                process.send(display);
                setInterval(() => {}, 60_000);
            }`,
        );

        writeFileSync(
            join(directory.path, "forks.mjs"),
            `import { fork } from "node:child_process";
            fork(new URL("./display.mjs", import.meta.url)).once("message", (display) => process.send(display));`,
        );

        writeFileSync(
            join(directory.path, "children.test.mjs"),
            `import { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } from "node:child_process";
            import cluster from "node:cluster";
            import { once } from "node:events";
            import { readdirSync, readFileSync, writeFileSync } from "node:fs";
            import { text } from "node:stream/consumers";
            import { fileURLToPath } from "node:url";
            import { promisify } from "node:util";
            import { Worker } from "node:worker_threads";
            import { test } from "vitest";
            import { readProcessIdentity } from ${JSON.stringify(join(workspace, "packages/utils/dist/index.js"))};
            const script = fileURLToPath(new URL("./display.mjs", import.meta.url));
            const command = JSON.stringify(process.execPath) + " " + JSON.stringify(script);
            const reply = async (source) => (await once(source, "message"))[0];
            const descendants = (pid) =>
                readdirSync("/proc/" + pid + "/task")
                    .flatMap((task) => readFileSync("/proc/" + pid + "/task/" + task + "/children", "utf8").split(" "))
                    .filter(Boolean)
                    .map(Number)
                    .flatMap((child) => [child, ...descendants(child)]);
            test("starts processes and threads", async () => {
                const thread = new Worker(new URL("data:text/javascript," + encodeURIComponent(
                    'import { fork } from "node:child_process"; import { parentPort } from "node:worker_threads";' +
                    'fork(' + JSON.stringify(script) + ').once("message", (display) => parentPort.postMessage(display));',
                )));
                cluster.setupPrimary({ exec: script });
                const children = {
                    forkedFromThread: await reply(thread),
                    fork: await reply(fork(script)),
                    forkedFromFork: await reply(fork(new URL("./forks.mjs", import.meta.url))),
                    cluster: await reply(cluster.fork()),
                    spawn: JSON.parse(await text(spawn(process.execPath, [script]).stdout)),
                    spawnSync: JSON.parse(spawnSync(process.execPath, [script], { encoding: "utf8" }).stdout),
                    exec: JSON.parse((await promisify(exec)(command)).stdout),
                    execSync: JSON.parse(execSync(command, { encoding: "utf8" })),
                    execFile: JSON.parse((await promisify(execFile)(process.execPath, [script])).stdout),
                    execFileSync: JSON.parse(execFileSync(process.execPath, [script], { encoding: "utf8" })),
                };
                const stopped = fork(script);
                await reply(stopped);
                stopped.kill();
                await once(stopped, "exit");
                const processes = descendants(process.pid).map((pid) => ({
                    ...readProcessIdentity(pid),
                    command: readFileSync("/proc/" + pid + "/comm", "utf8").trim(),
                }));
                await thread.terminate();
                const { WAYLAND_DISPLAY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS } = process.env;
                const display = { WAYLAND_DISPLAY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS };
                writeFileSync(new URL("./children.json", import.meta.url), JSON.stringify({ display, children, processes }));
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }

        const report = JSON.parse(readFileSync(join(directory.path, "children.json"), "utf8")) as {
            display: Record<string, string>;
            children: Record<string, Record<string, string>>;
            processes: (ProcessIdentity & { command: string })[];
        };

        const isRunning = (identity: ProcessIdentity) =>
            readProcessIdentity(identity.pid)?.startTime === identity.startTime;

        try {
            expect(report.display["XDG_RUNTIME_DIR"]).toMatch(/[/]gtkx-xdg-[A-Za-z0-9]{6}$/);

            expect(report.children).toEqual(
                Object.fromEntries(
                    [
                        "forkedFromThread",
                        "fork",
                        "forkedFromFork",
                        "cluster",
                        "spawn",
                        "spawnSync",
                        "exec",
                        "execSync",
                        "execFile",
                        "execFileSync",
                    ].map((name) => [name, report.display]),
                ),
            );

            const helpers = report.processes.filter(({ command }) => command === "sway" || command === "dbus-daemon");
            expect(helpers.map(({ command }) => command).toSorted()).toEqual(["dbus-daemon", "sway"]);
            await expect.poll(() => report.processes.some(isRunning)).toBe(false);
            await expect.poll(() => existsSync(report.display["XDG_RUNTIME_DIR"] ?? "")).toBe(false);
        } finally {
            for (const identity of report.processes.filter(isRunning)) {
                process.kill(identity.pid, "SIGKILL");
            }
        }
    });

    it("loads no display code in the threads a test starts", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-thread-"));
        mkdirSync(join(directory.path, "node_modules"));
        symlinkSync(join(workspace, "node_modules/vitest"), join(directory.path, "node_modules/vitest"), "dir");
        writeFileSync(join(directory.path, "package.json"), '{"type":"module"}');

        writeFileSync(
            join(directory.path, "vitest.config.mjs"),
            `import gtkx from ${JSON.stringify(pluginPath)};
            export default { plugins: [gtkx()], test: { include: ["*.test.mjs"] } };`,
        );

        writeFileSync(
            join(directory.path, "thread.test.mjs"),
            `import { once } from "node:events";
            import { existsSync, writeFileSync } from "node:fs";
            import { join } from "node:path";
            import { Worker } from "node:worker_threads";
            import { test } from "vitest";
            test("starts a thread", async () => {
                const thread = new Worker(new URL("data:text/javascript," + encodeURIComponent(
                    'import { Session } from "node:inspector/promises"; import { parentPort } from "node:worker_threads";' +
                    'const session = new Session(); const modules = []; session.connect();' +
                    'session.on("Debugger.scriptParsed", ({ params }) => modules.push(params.url));' +
                    'await session.post("Debugger.enable"); parentPort.postMessage(modules);',
                )));
                const [modules] = await once(thread, "message");
                await thread.terminate();
                const display = existsSync(join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY));
                writeFileSync(new URL("./thread.json", import.meta.url), JSON.stringify({ display, modules }));
            });`,
        );

        const runner = await createVitest({
            root: directory.path,
            config: join(directory.path, "vitest.config.mjs"),
            watch: false,
            reporters: [],
        });

        try {
            const results = await runner.start();
            expect(results.testModules.map((module) => module.state())).toEqual(["passed"]);
        } finally {
            await runner.close();
        }

        const report = JSON.parse(readFileSync(join(directory.path, "thread.json"), "utf8")) as {
            display: boolean;
            modules: string[];
        };

        const preload = new URL("../dist/worker-preload.js", import.meta.url).href;
        const packages = new URL("../../", import.meta.url).href;
        expect(report.display).toBe(true);
        expect(report.modules.filter((url) => url.startsWith(packages) && !url.startsWith(preload))).toEqual([]);
    });

    it("lets a worker with nothing left to run exit and tear down its display", () => {
        const preload = new URL("../dist/worker-preload.js", import.meta.url).href;

        const result = spawnSync(
            process.execPath,
            ["--import", preload, "--eval", "process.stdout.write(process.env.XDG_RUNTIME_DIR ?? '')"],
            { encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL" },
        );

        expect(result.signal).toBeNull();
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(/gtkx-xdg-/);
        expect(existsSync(result.stdout)).toBe(false);
    });

    it("ends a read of a worker's standard input", async () => {
        const preload = new URL("../dist/worker-preload.js", import.meta.url).href;

        const worker = spawn(
            process.execPath,
            ["--import", preload, "--eval", "process.exitCode = require('node:fs').readFileSync(0).length"],
            { stdio: ["pipe", "ignore", "inherit"], timeout: 60_000, killSignal: "SIGKILL" },
        );

        await once(worker, "exit");
        expect(worker.exitCode).toBe(0);
    });

    it("resolves its configuration without sway but fails to create the runner", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-missing-"));
        const config = join(directory.path, "vitest.config.mjs");
        writeFileSync(config, `import gtkx from ${JSON.stringify(pluginPath)}; export default { plugins: [gtkx()] };`);
        vi.stubEnv("PATH", writePathWithoutSway(directory.path));
        await expect(resolveConfig({ root: directory.path, config })).resolves.toBeDefined();
        await expect(createVitest({ root: directory.path, config, watch: false, reporters: [] })).rejects.toThrow();
    });

    it("rejects runs that share a worker between test files", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-shared-"));
        const config = join(directory.path, "vitest.config.mjs");
        writeFileSync(config, `import gtkx from ${JSON.stringify(pluginPath)}; export default { plugins: [gtkx()] };`);
        const sharedConfig = join(directory.path, "vitest.shared.config.mjs");

        writeFileSync(
            sharedConfig,
            `import gtkx from ${JSON.stringify(pluginPath)}; export default { plugins: [gtkx()], test: { isolate: false } };`,
        );

        await expect(
            createVitest({ root: directory.path, config, isolate: false, watch: false, reporters: [] }),
        ).rejects.toThrow();

        await expect(
            createVitest({ root: directory.path, config: sharedConfig, watch: false, reporters: [] }),
        ).rejects.toThrow();
    });

    it("rejects when sway is missing, leaving no runtime directory or environment changes", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-missing-"));
        const runtimeRoot = join(directory.path, "tmp");
        mkdirSync(runtimeRoot);

        const before = {
            runtime: process.env.XDG_RUNTIME_DIR,
            display: process.env.WAYLAND_DISPLAY,
            bus: process.env.DBUS_SESSION_BUS_ADDRESS,
        };

        vi.stubEnv("PATH", writePathWithoutSway(directory.path));
        vi.stubEnv("TMPDIR", runtimeRoot);
        await expect(startHeadlessDisplay(resolveHeadlessOptions({}))).rejects.toThrow();
        expect(readdirSync(runtimeRoot)).toEqual([]);

        expect({
            runtime: process.env.XDG_RUNTIME_DIR,
            display: process.env.WAYLAND_DISPLAY,
            bus: process.env.DBUS_SESSION_BUS_ADDRESS,
        }).toEqual(before);
    });

    it("rejects with the compositor's output when it exits after creating its socket", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-exiting-"));
        writeExitingCompositor(directory.path);
        vi.stubEnv("PATH", `${directory.path}:${process.env.PATH ?? ""}`);
        await expect(startHeadlessDisplay(resolveHeadlessOptions({}))).rejects.toThrow(COMPOSITOR_FAILURE);
    });

    it("rejects with the session bus's output when it exits after creating its socket", async () => {
        using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-exiting-"));
        writeExitingBus(directory.path);
        vi.stubEnv("PATH", `${directory.path}:${process.env.PATH ?? ""}`);
        await expect(startHeadlessDisplay(resolveHeadlessOptions({}))).rejects.toThrow(BUS_FAILURE);
    });

    it("stops processes that inherited its runtime and removes it on teardown", async () => {
        const stop = await startHeadlessDisplay(resolveHeadlessOptions({}));
        const runtime = process.env.XDG_RUNTIME_DIR;
        const loader = spawn(process.execPath, ["--eval", "setInterval(() => {}, 1000)"], { stdio: "ignore" });

        try {
            await new Promise((resolve, reject) => {
                loader.once("spawn", resolve);
                loader.once("error", reject);
            });

            stop();
            await expect.poll(() => loader.exitCode !== null || loader.signalCode !== null).toBe(true);
            await expect.poll(() => runtime === undefined || existsSync(runtime), { timeout: 5_000 }).toBe(false);
        } finally {
            loader.kill("SIGKILL");
        }
    });

    it.each(["listening", "missing"])(
        "gives Sway IPC clients its own compositor when the inherited SWAYSOCK is %s",
        async (state) => {
            using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-swaysock-"));
            const desktopSocket = join(directory.path, "desktop-sway.sock");
            let desktopConnections = 0;

            const desktop = createServer((connection) => {
                desktopConnections++;
                connection.destroy();
            });

            if (state === "listening") {
                await new Promise<void>((resolve) => desktop.listen(desktopSocket, resolve));
            }

            vi.stubEnv("SWAYSOCK", desktopSocket);
            vi.stubEnv("I3SOCK", desktopSocket);
            const stop = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));

            try {
                const { stdout } = await promisify(execFile)(resolveExecutable("swaymsg"), ["-t", "get_outputs", "-r"]);
                const [output] = JSON.parse(stdout) as { current_mode: { width: number; height: number } }[];
                expect(output?.current_mode).toMatchObject({ width: 640, height: 480 });
                expect(process.env.I3SOCK).toBe(process.env.SWAYSOCK);
                expect(desktopConnections).toBe(0);
                expect(existsSync(desktopSocket)).toBe(state === "listening");
            } finally {
                stop();
                desktop.close();
            }
        },
    );

    it.each(["normal", "delayed"])(
        "starts and tears down an owned display with %s compositor startup while restoring its caller's environment",
        async (startup) => {
            using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-vitest-compositor-"));
            const originalPath = process.env.PATH;

            try {
                if (startup === "delayed") {
                    writeDelayedCompositor(directory.path);
                    process.env.PATH = `${directory.path}:${originalPath ?? ""}`;
                }

                const before = {
                    runtime: process.env.XDG_RUNTIME_DIR,
                    display: process.env.WAYLAND_DISPLAY,
                    bus: process.env.DBUS_SESSION_BUS_ADDRESS,
                };

                const stop = await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" }));
                const runtime = process.env.XDG_RUNTIME_DIR;

                try {
                    expect(runtime).toBeDefined();

                    if (runtime === undefined) {
                        throw new Error("Missing display runtime directory");
                    }

                    expect(existsSync(join(runtime, process.env.WAYLAND_DISPLAY ?? ""))).toBe(true);
                } finally {
                    stop();
                    stop();
                }

                expect(process.env.XDG_RUNTIME_DIR).toBe(before.runtime);
                expect(process.env.WAYLAND_DISPLAY).toBe(before.display);
                expect(process.env.DBUS_SESSION_BUS_ADDRESS).toBe(before.bus);
                await expect.poll(() => runtime === undefined || existsSync(runtime), { timeout: 5_000 }).toBe(false);
            } finally {
                if (originalPath === undefined) {
                    delete process.env.PATH;
                } else {
                    process.env.PATH = originalPath;
                }
            }
        },
    );
});
