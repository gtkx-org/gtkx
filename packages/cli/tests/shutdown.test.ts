import { isProcessAlive, type ProcessIdentity, readProcessIdentity } from "@gtkx/utils";
import { resolveHeadlessOptions, startHeadlessDisplay } from "@gtkx/vitest/headless";
import { type ChildProcess, execFileSync, fork, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
    chmodSync,
    existsSync,
    globSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { createProject, linkWorkspaceBindings } from "./project.js";
import { invoke } from "./invoke.js";

type Exit = { code: number | null; signal: NodeJS.Signals | null };

const cliBin = (root: string, name = "gtkx.js") => join(root, "node_modules/@gtkx/cli/bin", name);

const observeChild = (child: ChildProcess) => {
    let output = "";
    const capture = (chunk: Buffer) => {
        output += chunk.toString();
    };
    child.stdout?.on("data", capture);
    child.stderr?.on("data", capture);
    const exited = new Promise<Exit>((resolve, reject) => {
        child.once("exit", (code, signal) => resolve({ code, signal }));
        child.once("error", reject);
    });
    const waitForExit = (): Promise<Exit> => exited;
    const waitForFile = async (path: string): Promise<void> => {
        await Promise.race([
            expect.poll(() => statSync(path, { throwIfNoEntry: false })?.size ?? 0).toBeGreaterThan(0),
            exited.then((exit) => {
                throw new Error(`Child exited before loading the application (${JSON.stringify(exit)}):\n${output}`);
            }),
        ]);
    };
    const stop = async (runner: ProcessIdentity | undefined): Promise<void> => {
        child.kill("SIGTERM");
        const timeout = setTimeout(() => {
            child.kill("SIGKILL");
            if (runner !== undefined && readProcessIdentity(runner.pid)?.startTime === runner.startTime) {
                process.kill(runner.pid, "SIGKILL");
            }
        }, 5000);
        try {
            await waitForExit();
        } finally {
            clearTimeout(timeout);
            if (runner !== undefined && readProcessIdentity(runner.pid)?.startTime === runner.startTime) {
                process.kill(runner.pid, "SIGKILL");
            }
        }
    };
    onTestFinished(() => stop(undefined));
    return { child, output: () => output, waitForExit, waitForFile, stop };
};

const startDisplay = async (): Promise<void> => {
    onTestFinished(await startHeadlessDisplay(resolveHeadlessOptions({ size: "640x480" })));
};

const quittingApplicationSource = (logPath: string): string =>
    `import * as Gio from "@gtkx/gi/gio";
    import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
    import { GSimpleAction } from "@gtkx/jsx/gio";
    import { createRoot, useApplication } from "@gtkx/react";
    import { appendFileSync } from "node:fs";
    import { type ReactNode, useEffect, useState } from "react";
    const useLogged = (name: string) =>
        useEffect(() => {
            appendFileSync(${JSON.stringify(logPath)}, name + " effect\\n");
            return () => appendFileSync(${JSON.stringify(logPath)}, name + " cleanup\\n");
        }, [name]);
    const Logged = ({ name, children }: { name: string; children?: ReactNode }) => {
        useLogged(name);
        return children;
    };
    const Content = () => {
        const application = useApplication();
        const [isBroken, setIsBroken] = useState(false);
        useLogged("content");
        useEffect(() => {
            const timer = setTimeout(() => {
                const way = process.env.QUIT_BY;
                if (way === "quit") application.quit();
                if (way === "close") application.getWindows()[0]?.close();
                if (way === "action") application.activateAction("quit", null);
                if (way === "error") setIsBroken(true);
            }, 100);
            return () => clearTimeout(timer);
        }, [application]);
        if (isBroken) throw new Error("Rendering failed");
        return null;
    };
    createRoot().render(
        <Logged name="root">
            <AdwApplication
                applicationId="org.gtkx.example"
                actions={<GSimpleAction name="quit" onActivate={() => Gio.Application.getDefault()?.quit()} />}
            >
                <AdwApplicationWindow><Content /></AdwApplicationWindow>
            </AdwApplication>
        </Logged>
    );
    createRoot().render(<Logged name="other root" />);`;

const startCommand = (root: string, command: string, ...args: string[]) =>
    observeChild(spawn(process.execPath, [cliBin(root), command, "--cwd", root, ...args], { stdio: "pipe" }));

const commandLineApplicationSource = (readyPath: string): string =>
    `import * as Gio from "@gtkx/gi/gio";
    import * as GLib from "@gtkx/gi/glib";
    import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
    import { createRoot } from "@gtkx/react";
    import { writeFileSync } from "node:fs";
    import { useEffect } from "react";
    const mainOptions = [
        { longName: "print-version", description: "Print the version" },
        { longName: "status", arg: GLib.OptionArg.INT, description: "Answer with this exit status" },
    ];
    const handleCommandLine = (commandLine: Gio.ApplicationCommandLine, application: Gio.Application): number => {
        const status = commandLine.getOptionsDict().lookupValue("status", null)?.getInt32() ?? 0;
        application.activate();
        commandLine.setExitStatus(status);
        commandLine.done();
        return status;
    };
    const MarkShown = () => {
        useEffect(() => writeFileSync(${JSON.stringify(readyPath)}, String(process.pid)), []);
        return null;
    };
    createRoot().render(
        <AdwApplication
            applicationId="org.gtkx.example"
            flags={Gio.ApplicationFlags.HANDLES_COMMAND_LINE}
            mainOptions={mainOptions}
            onHandleLocalOptions={(options) => (options.contains("print-version") ? 0 : -1)}
            onCommandLine={handleCommandLine}
        >
            <AdwApplicationWindow><MarkShown /></AdwApplicationWindow>
        </AdwApplication>
    );`;

const crashingApplicationSource = (handle: string): string =>
    `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
    import { createRoot, quit } from "@gtkx/react";
    import { useEffect } from "react";
    process.on("uncaughtException", () => { ${handle} });
    const Crash = () => {
        useEffect(() => {
            setTimeout(() => { throw new Error("Out of ink"); }, 100);
        }, []);
        return null;
    };
    createRoot().render(
        <AdwApplication applicationId="org.gtkx.example">
            <AdwApplicationWindow onCloseRequest={quit}><Crash /></AdwApplicationWindow>
        </AdwApplication>
    );`;

/** An app that handles `signal` itself: its listener logs that it is done after `delayMs`, then runs `end`. */
const signalHandlingApplicationSource = (
    logPath: string,
    { signal, delayMs = 200, end = "quit();" }: { signal: NodeJS.Signals; delayMs?: number; end?: string },
): string =>
    `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
    import { createRoot, quit } from "@gtkx/react";
    import { appendFileSync } from "node:fs";
    import { appendFile } from "node:fs/promises";
    import { setTimeout } from "node:timers/promises";
    import { useEffect } from "react";
    const signal = ${JSON.stringify(signal)};
    const handleSignal = async () => {
        await setTimeout(${String(delayMs)});
        appendFileSync(${JSON.stringify(logPath)}, "listener done\\n");
        ${end}
    };
    process.on(signal, handleSignal);
    const save = async () => {
        await setTimeout(100);
        await appendFile(${JSON.stringify(logPath)}, "saved\\n");
    };
    const Content = () => {
        useEffect(() => {
            appendFileSync(${JSON.stringify(logPath)}, "shown\\n");
            return () => void save();
        }, []);
        return null;
    };
    createRoot().render(
        <AdwApplication applicationId="org.gtkx.example">
            <AdwApplicationWindow><Content /></AdwApplicationWindow>
        </AdwApplication>
    );`;

const startSignalHandlingApplication = (
    project: ReturnType<typeof createProject>,
    options: Parameters<typeof signalHandlingApplicationSource>[1],
) => {
    const logPath = join(project.root, "signal.log");
    linkWorkspaceBindings(project.root);
    project.write("signal.log", "");
    project.write("src/index.tsx", signalHandlingApplicationSource(logPath, options));

    return { ...startCommand(project.root, "dev", "--headless"), logPath };
};

const failingTransitionSource = (action: string): string =>
    `import { startTransition, useEffect } from "react";
    import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
    import { createRoot, quit } from "@gtkx/react";
    const Content = () => {
        useEffect(() => {
            startTransition(${action});
            const timer = setTimeout(quit, 1000);
            return () => clearTimeout(timer);
        }, []);
        return null;
    };
    createRoot().render(
        <AdwApplication applicationId="org.gtkx.example">
            <AdwApplicationWindow><Content /></AdwApplicationWindow>
        </AdwApplication>
    );`;

const FAILING_TRANSITIONS = [
    ["throws", '() => { throw new Error("Saving failed"); }'],
    ["rejects", 'async () => { throw new Error("Saving failed"); }'],
] as const;

const loggedLines = (logPath: string): string[] =>
    readFileSync(logPath, "utf8")
        .split("\n")
        .filter((line) => line.length > 0);

const ALL_EFFECTS = ["root effect", "content effect", "other root effect"];
const ALL_CLEANUPS = ["content cleanup", "root cleanup", "other root cleanup"];

const withDevProcess = async (
    start: (root: string) => ChildProcess,
    stop: (child: ChildProcess) => void,
): Promise<void> => {
    using project = createProject();
    const readyPath = join(project.root, "ready.txt");
    const cleanupPath = join(project.root, "cleanup.txt");
    project.write(
        "src/index.ts",
        `import { onExit } from "@gtkx/runtime";
        import { renameSync, writeFileSync } from "node:fs";
        onExit(() => writeFileSync(${JSON.stringify(cleanupPath)}, String(process.pid)));
        writeFileSync(${JSON.stringify(readyPath)} + ".tmp", String(process.pid));
        renameSync(${JSON.stringify(readyPath)} + ".tmp", ${JSON.stringify(readyPath)});`,
    );
    await startDisplay();
    let runner: ProcessIdentity | undefined;
    const running = observeChild(start(project.root));
    try {
        await running.waitForFile(readyPath);
        const runnerPid = Number(readFileSync(readyPath, "utf8"));
        runner = readProcessIdentity(runnerPid);
        expect(runner).toBeDefined();
        stop(running.child);
        expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
        expect(readFileSync(cleanupPath, "utf8")).toBe(String(runnerPid));
        expect(isProcessAlive(runnerPid)).toBe(false);
    } finally {
        await running.stop(runner);
    }
};

describe("development process shutdown", () => {
    it.each(["SIGTERM", "SIGINT"] as const)("forwards %s and waits for application cleanup", async (signal) => {
        await withDevProcess(
            (root) => spawn(process.execPath, [cliBin(root), "dev", "--cwd", root], { stdio: "pipe" }),
            (child) => {
                expect(child.kill(signal)).toBe(true);
            },
        );
    });

    it.each(["SIGTERM", "SIGINT"] as const)("unmounts every root when stopped by %s", async (signal) => {
        using project = createProject();
        const logPath = join(project.root, "cleanup.log");
        linkWorkspaceBindings(project.root);
        project.write("cleanup.log", "");
        project.write("src/index.tsx", quittingApplicationSource(logPath));
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await expect.poll(() => loggedLines(logPath)).toEqual(expect.arrayContaining(ALL_EFFECTS));
            expect(running.child.kill(signal)).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(loggedLines(logPath).filter((line) => line.endsWith("cleanup"))).toEqual(ALL_CLEANUPS);
        } finally {
            await running.stop(undefined);
        }
    });

    it.each([
        { signal: "SIGTERM", delayMs: 200 },
        { signal: "SIGINT", delayMs: 5500 },
    ] as const)(
        "waits for the application's own $signal listener and the work that cleanups start",
        async ({ signal, delayMs }) => {
            using project = createProject();
            const running = startSignalHandlingApplication(project, { signal, delayMs });
            await running.waitForFile(running.logPath);
            expect(running.child.kill(signal)).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(loggedLines(running.logPath)).toEqual(["shown", "listener done", "saved"]);
        },
    );

    it("stops when the application removes its own listener and sends the signal again", async () => {
        using project = createProject();
        const running = startSignalHandlingApplication(project, {
            signal: "SIGINT",
            end: "process.off(signal, handleSignal); process.kill(process.pid, signal);",
        });
        await running.waitForFile(running.logPath);
        expect(running.child.kill("SIGINT")).toBe(true);
        expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
    });

    it("ends at a second signal while the application's own listener does not quit", async () => {
        using project = createProject();
        const running = startSignalHandlingApplication(project, { signal: "SIGINT", delayMs: 600, end: "" });
        await running.waitForFile(running.logPath);
        expect(running.child.kill("SIGINT")).toBe(true);
        await expect.poll(() => loggedLines(running.logPath)).toContain("listener done");
        expect(running.child.kill("SIGINT")).toBe(true);
        expect(await running.waitForExit()).toEqual({ code: 130, signal: null });
    });

    it("waits for the application's own SIGTERM listener before a restart", async () => {
        using project = createProject();
        const running = startSignalHandlingApplication(project, { signal: "SIGTERM" });
        try {
            await running.waitForFile(running.logPath);
            project.write("gtkx.config.ts", `${readFileSync(join(project.root, "gtkx.config.ts"), "utf8")}\n`);
            await expect.poll(() => loggedLines(running.logPath)).toEqual(["shown", "listener done", "saved", "shown"]);
        } finally {
            await running.stop(undefined);
        }
    });

    it("reports a shutdown only when stopped, not when restarting for a configuration change", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const launchesPath = join(project.root, "launches.txt");
        project.write(
            "src/index.ts",
            `import { appendFileSync, writeFileSync } from "node:fs";
            appendFileSync(${JSON.stringify(launchesPath)}, "x");
            writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));`,
        );
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(readyPath);
            project.write("gtkx.config.ts", `${readFileSync(join(project.root, "gtkx.config.ts"), "utf8")}\n`);
            await expect.poll(() => readFileSync(launchesPath, "utf8")).toBe("xx");
            expect(running.output()).toContain("Restarting dev runner");
            expect(running.output()).not.toContain("Received shutdown signal");
            expect(running.child.kill("SIGTERM")).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(running.output().match(/Received shutdown signal/g)).toHaveLength(1);
        } finally {
            await running.stop(undefined);
        }
    });

    it("stops without a module error when interrupted while the entry is still loading", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        project.write("src/later.ts", 'export const later = "loaded";');
        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));
            for (let round = 0; ; round++) {
                const specifier = "./later.js?round=" + String(round);
                await import(/* @vite-ignore */ specifier);
            }`,
        );
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(readyPath);
            expect(running.child.kill("SIGINT")).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(running.output()).not.toContain("Error when evaluating");
        } finally {
            await running.stop(undefined);
        }
    });

    it("restarts without a module error when a file changes while the entry is still loading", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const launchesPath = join(project.root, "launches.txt");
        project.write("src/later.ts", 'export const later = "loaded";');
        project.write(
            "src/index.ts",
            `import { appendFileSync, writeFileSync } from "node:fs";
            appendFileSync(${JSON.stringify(launchesPath)}, "x");
            for (let round = 0; ; round++) {
                const specifier = "./later.js?round=" + String(round);
                await import(/* @vite-ignore */ specifier);
                writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));
            }`,
        );
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(readyPath);
            project.write("src/later.ts", 'export const later = "edited";');
            await expect.poll(() => readFileSync(launchesPath, "utf8")).toBe("xx");
            expect(running.output()).not.toContain("Error when evaluating");
            expect(running.output()).not.toContain("Application error");
            expect(running.child.kill("SIGTERM")).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
        } finally {
            await running.stop(undefined);
        }
    });

    it("keeps the session bus available during cleanup after a terminal interrupt", async () => {
        using project = createProject({ codegen: true, libraries: ["Gio-2.0"] });
        const readyPath = join(project.root, "ready.txt");
        const cleanupPath = join(project.root, "cleanup.txt");
        project.write(
            "src/index.ts",
            `import { BusType, DBusCallFlags, busGetSync } from "@gtkx/gi/gio";
            import { onExit } from "@gtkx/runtime";
            import { renameSync, writeFileSync } from "node:fs";
            const bus = busGetSync(BusType.SESSION, null);
            bus.setExitOnClose(false);
            onExit(() => {
                bus.callSync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetId", null, null, DBusCallFlags.NONE, 1000, null);
                writeFileSync(${JSON.stringify(cleanupPath)}, "bus available");
            });
            writeFileSync(${JSON.stringify(readyPath)} + ".tmp", String(process.pid));
            renameSync(${JSON.stringify(readyPath)} + ".tmp", ${JSON.stringify(readyPath)});`,
        );
        const running = observeChild(
            spawn(
                process.execPath,
                [cliBin(project.root), "dev", "--cwd", project.root, "--headless", "--size", "640x480"],
                {
                    stdio: "pipe",
                    detached: true,
                },
            ),
        );
        let runner: ProcessIdentity | undefined;
        try {
            await running.waitForFile(readyPath);
            const runnerPid = Number(readFileSync(readyPath, "utf8"));
            runner = readProcessIdentity(runnerPid);
            const supervisorPid = running.child.pid;
            if (supervisorPid === undefined) {
                throw new Error("The dev supervisor did not start");
            }
            process.kill(-supervisorPid, "SIGINT");
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(readFileSync(cleanupPath, "utf8")).toBe("bus available");
            expect(isProcessAlive(runnerPid)).toBe(false);
        } finally {
            await running.stop(runner);
        }
    });

    it("reports the pending timer that outlives the application before stopping", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        linkWorkspaceBindings(project.root);
        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot, quit } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            setInterval(() => undefined, 60_000);
            const QuitWhenShown = () => {
                useEffect(() => {
                    writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));
                    setTimeout(quit, 0);
                }, []);
                return null;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><QuitWhenShown /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(readyPath);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(running.output()).toContain("Timeout");
        } finally {
            await running.stop(undefined);
        }
    });

    it("ends each launch with the application's own status", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        linkWorkspaceBindings(project.root);
        project.write("src/index.tsx", commandLineApplicationSource(readyPath));
        await startDisplay();
        const primary = startCommand(project.root, "dev");
        try {
            await primary.waitForFile(readyPath);
            await Promise.all(
                [
                    { args: [], code: 0 },
                    { args: ["--status", "7"], code: 7 },
                    { args: ["--print-version"], code: 0 },
                    { args: ["--unknown"], code: 1 },
                ].map(async ({ args, code }) => {
                    const launch = startCommand(project.root, "dev", "--", ...args);
                    expect(await launch.waitForExit()).toEqual({ code, signal: null });
                }),
            );
        } finally {
            await primary.stop(undefined);
        }
    });

    it("reports once that the application quit while its entry was loading", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write(
            "src/index.tsx",
            `import { AdwApplication } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            const quit = Promise.withResolvers<void>();
            createRoot().render(
                <AdwApplication
                    applicationId="org.gtkx.example"
                    onShutdown={() => void setTimeout(quit.resolve, 200)}
                />
            );
            await quit.promise;`,
        );
        const running = startCommand(project.root, "dev", "--headless");
        expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
        expect(running.output().match(/Application quit/g)).toHaveLength(1);
    });

    it.each([
        ["always", "process.exit(1);"],
        ["when no other listener does", 'if (process.listenerCount("uncaughtException") === 1) process.exit(1);'],
    ])("starts the application again on a save after its crash handler that %s exits", async (_when, handle) => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        linkWorkspaceBindings(project.root);
        project.write("src/index.tsx", crashingApplicationSource(handle));
        const running = startCommand(project.root, "dev", "--headless");
        await expect.poll(running.output).toContain("Waiting for a change");
        project.write(
            "src/index.tsx",
            `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(readyPath)}, "ready");`,
        );
        await running.waitForFile(readyPath);
    });

    it.each(FAILING_TRANSITIONS)("stops the application when a transition %s", async (_how, action) => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("src/index.tsx", failingTransitionSource(action));
        const running = startCommand(project.root, "dev", "--headless");
        await expect.poll(running.output).toContain("Waiting for a change");
    });

    it("ends with the application's status when it quits after handling an uncaught error", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("src/index.tsx", crashingApplicationSource("process.exitCode = 3; quit();"));
        const running = startCommand(project.root, "dev", "--headless");
        expect(await running.waitForExit()).toEqual({ code: 3, signal: null });
    });

    it("does not blame the command line when the application cannot register its ID", async () => {
        using project = createProject();
        const ownedPath = join(project.root, "owned.txt");
        linkWorkspaceBindings(project.root);
        project.write(
            "owner.mjs",
            `import * as Gio from "@gtkx/gi/gio";
            import * as GLib from "@gtkx/gi/glib";
            import { writeFileSync } from "node:fs";
            const connection = Gio.busGetSync(Gio.BusType.SESSION, null);
            connection.callSync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "RequestName",
                new GLib.Variant("(su)", ["org.gtkx.example", 4]), null, Gio.DBusCallFlags.NONE, -1, null);
            writeFileSync(${JSON.stringify(ownedPath)}, String(process.pid));
            setInterval(() => connection.getUniqueName(), 60_000);`,
        );
        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow />
                </AdwApplication>
            );`,
        );
        await startDisplay();
        const owner = observeChild(
            spawn(process.execPath, [join(project.root, "owner.mjs")], { cwd: project.root, stdio: "pipe" }),
        );
        try {
            await owner.waitForFile(ownedPath);
            const running = observeChild(
                spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
            );
            try {
                expect(await running.waitForExit()).toEqual({ code: 1, signal: null });
                expect(running.output()).toContain("Failed to register");
                expect(running.output()).toContain("could not register its ID");
                expect(running.output()).not.toContain("refused its command line");
            } finally {
                await running.stop(undefined);
            }
        } finally {
            await owner.stop(undefined);
        }
    });

    it("unmounts the application before a full restart", async () => {
        using project = createProject();
        const effectsPath = join(project.root, "effects.txt");
        linkWorkspaceBindings(project.root);
        const entry = `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { appendFileSync } from "node:fs";
            import { useEffect } from "react";
            const record = (event: string) => appendFileSync(${JSON.stringify(effectsPath)}, event + " " + String(process.pid) + "\\n");
            const Content = () => {
                useEffect(() => {
                    record("mount");
                    return () => record("cleanup");
                }, []);
                return null;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Content /></AdwApplicationWindow>
                </AdwApplication>
            );`;
        project.write("src/index.tsx", entry);
        const effects = () => readFileSync(effectsPath, "utf8").trim().split("\n");
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(effectsPath);
            const [mounted] = effects();
            project.write("src/index.tsx", `${entry}\nconsole.log("edited");`);
            await expect.poll(() => effects().filter((line) => line.startsWith("mount "))).toHaveLength(2);
            expect(effects()).toEqual([
                mounted,
                mounted?.replace("mount", "cleanup"),
                expect.stringMatching(/^mount /),
            ]);
        } finally {
            await running.stop(undefined);
        }
    });

    it("restarts an application whose cleanup never returns", async () => {
        using project = createProject();
        const firstPath = join(project.root, "first.txt");
        const secondPath = join(project.root, "second.txt");
        linkWorkspaceBindings(project.root);
        const entry = `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot } from "@gtkx/react";
            import { existsSync, writeFileSync } from "node:fs";
            import { useEffect } from "react";
            const isFirst = !existsSync(${JSON.stringify(firstPath)});
            const Content = () => {
                useEffect(() => {
                    writeFileSync(isFirst ? ${JSON.stringify(firstPath)} : ${JSON.stringify(secondPath)}, "1");
                    return () => {
                        if (isFirst) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
                    };
                }, []);
                return null;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow><Content /></AdwApplicationWindow>
                </AdwApplication>
            );`;
        project.write("src/index.tsx", entry);
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(firstPath);
            project.write("src/index.tsx", `${entry}\nconsole.log("edited");`);
            await running.waitForFile(secondPath);
            expect(running.child.exitCode).toBeNull();
        } finally {
            await running.stop(undefined);
        }
    });

    it("reports the signal that ended the application and stops with its status", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        project.write(
            "src/index.ts",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));
            setTimeout(() => process.kill(process.pid, "SIGKILL"), 100);`,
        );
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(readyPath);
            expect(await running.waitForExit()).toEqual({ code: 137, signal: null });
            expect(running.output()).toContain("SIGKILL");
        } finally {
            await running.stop(undefined);
        }
    });

    it("starts the application again when it dies from a signal during a full restart", async () => {
        using project = createProject();
        const firstPath = join(project.root, "first.txt");
        const secondPath = join(project.root, "second.txt");
        const entry = `import { existsSync, writeFileSync } from "node:fs";
            writeFileSync(existsSync(${JSON.stringify(firstPath)}) ? ${JSON.stringify(secondPath)} : ${JSON.stringify(firstPath)}, "1");
            process.once("exit", () => process.kill(process.pid, "SIGKILL"));`;
        project.write("src/index.ts", entry);
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], { stdio: "pipe" }),
        );
        try {
            await running.waitForFile(firstPath);
            project.write("src/index.ts", `${entry}\nconsole.log("edited");`);
            await running.waitForFile(secondPath);
            expect(running.child.exitCode).toBeNull();
        } finally {
            await running.stop(undefined);
        }
    });

    it("cleans up the application when the runner's IPC connection closes", async () => {
        await withDevProcess(
            (root) => {
                const child = fork(cliBin(root, "gtkx-dev-runner.js"), [], { cwd: root, silent: true, execArgv: [] });
                child.once("message", () => {
                    child.send({
                        entryPath: "src/index.ts",
                        configFile: "gtkx.config.ts",
                        workerDir: join(root, "node_modules"),
                    });
                });
                return child;
            },
            (child) => {
                expect(child.connected).toBe(true);
                child.disconnect();
            },
        );
    });
});

describe("built application shutdown", () => {
    it("runs effect cleanups before the app dies of each termination signal", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const cleanupPath = join(project.root, "cleanup.txt");
        linkWorkspaceBindings(project.root);
        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { createRoot, quit } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            const Content = () => {
                useEffect(() => {
                    writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));
                    return () => writeFileSync(${JSON.stringify(cleanupPath)}, String(process.pid));
                }, []);
                return null;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow onCloseRequest={quit}><Content /></AdwApplicationWindow>
                </AdwApplication>
            );`,
        );
        await invoke(["build", "--cwd", project.root]);
        await startDisplay();
        for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
            rmSync(readyPath, { force: true });
            rmSync(cleanupPath, { force: true });
            const running = observeChild(
                spawn(process.execPath, [join(project.root, "dist/bundle.mjs")], { stdio: "pipe" }),
            );
            await running.waitForFile(readyPath);
            expect(running.child.kill(signal)).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: null, signal });
            expect(existsSync(cleanupPath)).toBe(true);
        }
    });

    it("unmounts every root before the app exits, whichever way it quits", async () => {
        using project = createProject();
        const logPath = join(project.root, "cleanup.log");
        linkWorkspaceBindings(project.root);
        project.write("src/index.tsx", quittingApplicationSource(logPath));
        await invoke(["build", "--cwd", project.root]);
        const cleanups = () => loggedLines(logPath).filter((line) => line.endsWith("cleanup"));
        const start = async (way: string) => {
            writeFileSync(logPath, "");
            const running = observeChild(
                spawn(process.execPath, [join(project.root, "dist/bundle.mjs")], {
                    stdio: "pipe",
                    env: { ...process.env, QUIT_BY: way },
                }),
            );
            await expect.poll(() => loggedLines(logPath)).toEqual(expect.arrayContaining(ALL_EFFECTS));
            return running;
        };
        await startDisplay();
        for (const way of ["quit", "close", "action"]) {
            const running = await start(way);
            expect(await running.waitForExit()).toEqual({ code: 0, signal: null });
            expect(cleanups()).toEqual(ALL_CLEANUPS);
        }
        for (const signal of ["SIGTERM", "SIGINT"] as const) {
            const running = await start(signal);
            expect(running.child.kill(signal)).toBe(true);
            expect(await running.waitForExit()).toEqual({ code: null, signal });
            expect(cleanups()).toEqual(ALL_CLEANUPS);
        }
        const failing = await start("error");
        expect(await failing.waitForExit()).toEqual({ code: 1, signal: null });
        expect(cleanups()).toEqual(["root cleanup", "content cleanup"]);
    });

    it.each(FAILING_TRANSITIONS)("fails when a transition %s", async (_how, action) => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        project.write("src/index.tsx", failingTransitionSource(action));
        await invoke(["build", "--cwd", project.root]);
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [join(project.root, "dist/bundle.mjs")], { stdio: "pipe" }),
        );
        expect(await running.waitForExit()).toEqual({ code: 1, signal: null });
    });
});

const blockingPluginSource = (hook: string, readyPath: string): string =>
    `import { writeFileSync } from "node:fs";
    export default {
        plugins: [{
            name: "block",
            ${hook}() {
                writeFileSync(${JSON.stringify(readyPath)}, "ready");
                return new Promise(() => setInterval(() => undefined, 60_000));
            },
        }],
    };`;

const DEPLOY_CONFIG = {
    applicationIcon: "icon.svg",
    deploy: {
        name: "Interrupted Example",
        summary: "Exercises an interrupted deployment",
        categories: ["Utility"],
        description: ["An application used to exercise a deployment that a signal interrupts while it is running."],
        developer: { name: "GTKX", email: "hello@gtkx.dev" },
        license: "MIT",
        homepage: "https://gtkx.dev",
        node: { source: "host", shouldStrip: false },
        tools: { nfpm: "tools/nfpm.mjs" },
    },
};

const createDeployableProject = (config: Record<string, unknown> = {}) => {
    const project = createProject({ ...DEPLOY_CONFIG, ...config });
    project.write("LICENSE", "MIT License\nCopyright GTKX\nPermission is hereby granted, free of charge.\n");
    project.write("icon.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>');

    return project;
};

const createDeployProject = () => {
    const project = createDeployableProject();
    linkWorkspaceBindings(project.root);
    const writeTool = (source: string): void => {
        project.write("tools/nfpm.mjs", `#!${process.execPath}\nimport { writeFileSync } from "node:fs";\n${source}`);
        chmodSync(join(project.root, "tools/nfpm.mjs"), 0o755);
    };
    writeTool('writeFileSync(process.argv[process.argv.indexOf("--target") + 1], "package");');

    return { ...project, writeTool };
};

const outputFiles = (directory: string): Record<string, string> =>
    Object.fromEntries(
        readdirSync(directory, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => join(entry.parentPath, entry.name))
            .map((path) => [path, createHash("sha256").update(readFileSync(path)).digest("hex")]),
    );

const stagedOutputs = (root: string): string[] => globSync(".gtkx/output-*", { cwd: root });

describe("interrupted commands", () => {
    it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("restores the previous build on %s", async (signal) => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        await invoke(["build", "--cwd", project.root]);
        const previous = outputFiles(join(project.root, "dist"));
        project.write("vite.config.ts", blockingPluginSource("generateBundle", readyPath));

        const running = startCommand(project.root, "build");
        await running.waitForFile(readyPath);
        running.child.kill(signal);

        expect(await running.waitForExit()).toEqual({ code: null, signal });
        expect(outputFiles(join(project.root, "dist"))).toEqual(previous);
        expect(stagedOutputs(project.root)).toEqual([]);
    });

    it("restores the previous build when a signal arrives while the bundler writes files", async () => {
        using project = createProject();
        await invoke(["build", "--cwd", project.root]);
        const previous = outputFiles(join(project.root, "dist"));
        project.write(
            "vite.config.ts",
            `export default {
                plugins: [{
                    name: "emit-many",
                    generateBundle() {
                        for (let index = 0; index < 4000; index++) {
                            this.emitFile({ type: "asset", fileName: "many/" + index + ".txt", source: String(index) });
                        }
                    },
                }],
            };`,
        );

        const running = startCommand(project.root, "build");
        await expect.poll(() => existsSync(join(project.root, "dist/many")), { interval: 1 }).toBe(true);
        running.child.kill("SIGINT");

        expect(await running.waitForExit()).toEqual({ code: null, signal: "SIGINT" });
        expect(outputFiles(join(project.root, "dist"))).toEqual(previous);
        expect(stagedOutputs(project.root)).toEqual([]);
    });

    it("restores the previous build and deployment when a deployment is interrupted while it builds", async () => {
        using project = createDeployProject();
        const readyPath = join(project.root, "ready.txt");
        await invoke(["deploy", "--cwd", project.root, "--target", "deb"]);
        const previousBuild = outputFiles(join(project.root, "dist"));
        const previousDeployment = outputFiles(join(project.root, "build"));
        project.write("vite.config.ts", blockingPluginSource("generateBundle", readyPath));

        const running = startCommand(project.root, "deploy", "--target", "deb");
        await running.waitForFile(readyPath);
        running.child.kill("SIGINT");

        expect(await running.waitForExit()).toEqual({ code: null, signal: "SIGINT" });
        expect(outputFiles(join(project.root, "dist"))).toEqual(previousBuild);
        expect(outputFiles(join(project.root, "build"))).toEqual(previousDeployment);
        expect(stagedOutputs(project.root)).toEqual([]);
    });

    it("stops the packaging tool before it restores an interrupted deployment", async () => {
        using project = createDeployProject();
        const readyPath = join(project.root, "ready.txt");
        await invoke(["deploy", "--cwd", project.root, "--target", "deb"]);
        const previous = outputFiles(join(project.root, "build"));
        project.writeTool(
            `writeFileSync(${JSON.stringify(readyPath)}, String(process.pid));\nsetInterval(() => undefined, 60_000);`,
        );

        const running = startCommand(project.root, "deploy", "--target", "deb");
        await running.waitForFile(readyPath);
        running.child.kill("SIGTERM");

        expect(await running.waitForExit()).toEqual({ code: null, signal: "SIGTERM" });
        expect(isProcessAlive(Number(readFileSync(readyPath, "utf8")))).toBe(false);
        expect(outputFiles(join(project.root, "build"))).toEqual(previous);
        expect(stagedOutputs(project.root)).toEqual([]);
    });

    it.each([["build"], ["deploy", "--print-manifests"]])(
        "ends gtkx %s while it generates bindings",
        async (command, ...args) => {
            using project = createDeployableProject({ codegen: true, libraries: ["Probe-1.0"], girPath: ["gir"] });
            const girFile = join(project.root, "gir/Probe-1.0.gir");
            mkdirSync(join(project.root, "gir"));
            execFileSync("mkfifo", [girFile]);

            const running = startCommand(project.root, command, ...args);
            await using _gir = await open(girFile, "w");
            running.child.kill("SIGINT");

            expect(await running.waitForExit()).toEqual({ code: null, signal: "SIGINT" });
        },
    );

    it.each(["build", "codegen", "deploy", "dev", "storybook"])(
        "removes the staging folder of gtkx %s interrupted while it extracts messages",
        async (command) => {
            using project = createDeployableProject();
            const readyPath = join(project.root, "ready.txt");
            const tools = join(project.root, "tools");
            const stagedMessages = (): string[] => globSync(".gtkx/i18n-*", { cwd: project.root });
            project.write("po/LINGUAS", "");
            project.write("src/index.ts", 'import { t } from "@gtkx/i18n";\nexport const greeting = t("Hello");');
            project.write(".storybook/main.ts", 'export default { stories: ["src/**/*.stories.tsx"] };');
            project.write("tools/msgcat", `#!/bin/sh\necho $$ > ${JSON.stringify(readyPath)}\nexec sleep 60`);
            chmodSync(join(tools, "msgcat"), 0o755);

            const running = observeChild(
                spawn(process.execPath, [cliBin(project.root), command, "--cwd", project.root], {
                    stdio: "pipe",
                    env: { ...process.env, PATH: `${tools}:${process.env.PATH ?? ""}` },
                }),
            );
            await running.waitForFile(readyPath);
            expect(stagedMessages()).toHaveLength(1);
            running.child.kill("SIGINT");

            expect(await running.waitForExit()).toEqual({ code: null, signal: "SIGINT" });
            expect(stagedMessages()).toEqual([]);
            expect(isProcessAlive(Number(readFileSync(readyPath, "utf8")))).toBe(false);
        },
    );

    it("removes the staging folders of an application process interrupted while it starts", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        const temporary = join(project.root, "tmp");
        mkdirSync(temporary);
        project.write("vite.config.ts", blockingPluginSource("configureServer", readyPath));
        await startDisplay();
        const running = observeChild(
            spawn(process.execPath, [cliBin(project.root), "dev", "--cwd", project.root], {
                stdio: "pipe",
                env: { ...process.env, TMPDIR: temporary },
            }),
        );
        await running.waitForFile(readyPath);
        expect(readdirSync(temporary)).not.toEqual([]);
        running.child.kill("SIGINT");
        await running.waitForExit();
        expect(readdirSync(temporary)).toEqual([]);
    });
});
