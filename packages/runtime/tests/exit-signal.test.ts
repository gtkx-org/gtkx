import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { collectOutput, waitForMarker } from "./helpers/child-output.js";

type SignalledExit = {
    code: number | null;
    signal: NodeJS.Signals | null;
};

type SignalledRun = SignalledExit & {
    output: string;
};

const FIXTURE = fileURLToPath(new URL("fixtures/exit-signal.ts", import.meta.url));
const TSX_LOADER = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;
const FIXTURE_ARGS = ["--import", TSX_LOADER, FIXTURE];
const READY_MARKER = "READY";
const READY_SUBJECT = "the exit fixture";
const EXIT_MARKER = "ONEXIT RAN";
const HANDLED_EXIT_CODE = 7;

const startFixture = (mode?: string): ChildProcess => {
    const args = mode === undefined ? FIXTURE_ARGS : [...FIXTURE_ARGS, mode];
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });

    onTestFinished(() => {
        child.kill("SIGKILL");
    });

    return child;
};

const waitForClose = (child: ChildProcess): Promise<SignalledExit> =>
    new Promise<SignalledExit>((resolve) => {
        child.once("close", (code, signal) => {
            resolve({ code, signal });
        });
    });

const runUntilSignalled = async (signal: NodeJS.Signals, mode?: string): Promise<SignalledRun> => {
    const child = startFixture(mode);
    const read = collectOutput(child);
    const closed = waitForClose(child);
    await waitForMarker({ child, read, marker: READY_MARKER, subject: READY_SUBJECT });
    child.kill(signal);
    const exit = await closed;

    return { output: read(), ...exit };
};

const runToCompletion = async (mode: string): Promise<SignalledRun> => {
    const child = startFixture(mode);
    const read = collectOutput(child);
    const exit = await waitForClose(child);

    return { output: read(), ...exit };
};

describe("onExit for a process stopped by a signal", () => {
    it("runs the registered callbacks on SIGINT, then dies of the signal", async () => {
        const run = await runUntilSignalled("SIGINT");
        expect(run.output).toContain(EXIT_MARKER);
        expect(run.signal).toBe("SIGINT");
    });

    it("runs the registered callbacks on SIGTERM, then dies of the signal", async () => {
        const run = await runUntilSignalled("SIGTERM");
        expect(run.output).toContain(EXIT_MARKER);
        expect(run.signal).toBe("SIGTERM");
    });

    it.each<NodeJS.Signals>(["SIGHUP", "SIGINT", "SIGTERM"])(
        "runs the registered callbacks before those of signal-exit on %s, then dies of the signal",
        async (signal) => {
            const run = await runUntilSignalled(signal, "signal-exit");
            const [first, ...others] = run.output.split("\n").filter((line) => line.endsWith(" RAN"));
            expect(first).toBe(EXIT_MARKER);
            expect(others.toSorted()).toEqual(["SIGNAL-EXIT 3 RAN", "SIGNAL-EXIT 4 RAN"]);
            expect(run.signal).toBe(signal);
        },
    );

    it("dies of the signal after a listener received what a callback threw", async () => {
        const run = await runUntilSignalled("SIGTERM", "failing");
        expect(run.output).toContain("REPORTED");
        expect(run.signal).toBe("SIGTERM");
    });

    it.each(["handled", "handled signal-exit"])(
        "leaves the exit to a handler the process installed itself: %s",
        async (mode) => {
            const run = await runUntilSignalled("SIGTERM", mode);
            expect(run.code).toBe(HANDLED_EXIT_CODE);
            expect(run.output).toContain(EXIT_MARKER);
        },
    );
});

describe("a process that only imports the runtime", () => {
    it.each<NodeJS.Signals>(["SIGHUP", "SIGINT", "SIGTERM"])(
        "ends by %s while it runs synchronous code",
        async (signal) => {
            const run = await runUntilSignalled(signal, "blocked");
            expect(run.signal).toBe(signal);
        },
    );
});

describe("a process ended by native code", () => {
    it("exits with the native status when a native call exits the process", async () => {
        const run = await runToCompletion("native-exit");
        expect(run.output).toContain("--help-gapplication");
        expect(run.output).not.toContain("panic");
        expect(run.code).toBe(0);
    });
});
