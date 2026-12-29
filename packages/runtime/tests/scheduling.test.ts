import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { runloopBackends } from "./helpers/runloop-backends.js";

const run = promisify(execFile);
const fixture = fileURLToPath(new URL("./fixtures/scheduling.ts", import.meta.url));
const loader = new URL("../../../scripts/register-workspace-loader.ts", import.meta.url).href;

describe.each(runloopBackends)("on the $name backend", ({ name, env }) => {
    const runFixture = async (signal: AbortSignal, mode: string, ...args: string[]): Promise<string> => {
        const result = await run(process.execPath, ["--import", loader, fixture, mode, ...args], {
            env,
            signal,
        });

        return result.stdout;
    };

    test.runIf(name === "libuv")(
        "runtime-supplied dispatch budgets yield to JavaScript timers under continuously ready GLib work",
        async ({ signal }) => {
            const longBudgetMs = 12;
            const callMs = 0.5;
            const callsInIdleTurn = 1;

            const measureCallsPerTurn = async (budgetMs: number): Promise<number> => {
                const measured: unknown = JSON.parse(await runFixture(signal, "budget", String(budgetMs)));
                expect(measured).toHaveProperty("timers", 3);

                if (typeof measured !== "object" || measured === null || !("mostCallsPerTurn" in measured)) {
                    throw new Error("The scheduler fixture did not return a dispatch count");
                }

                return Number(measured.mostCallsPerTurn);
            };

            const short = await measureCallsPerTurn(0.1);
            const long = await measureCallsPerTurn(longBudgetMs);
            expect(short).toBeLessThanOrEqual(1 + callsInIdleTurn);
            expect(long).toBeGreaterThan(1 + callsInIdleTurn);
            expect(long).toBeLessThanOrEqual(longBudgetMs / callMs + callsInIdleTurn);
        },
    );

    test("gives JavaScript a turn at least every three milliseconds while an idle GLib source stays ready", async ({
        signal,
    }) => {
        const turns: unknown = JSON.parse(await runFixture(signal, "idle-turns"));

        if (typeof turns !== "object" || turns === null || !("busy" in turns) || !("windowMs" in turns)) {
            throw new Error("The scheduler fixture did not return turn counts");
        }

        expect(turns.busy).toBeGreaterThan(Number(turns.windowMs) / 3);
    });

    test("keeps both idle GLib work and a busy JavaScript loop moving", async ({ signal }) => {
        const progress: unknown = JSON.parse(await runFixture(signal, "idle-progress"));

        if (typeof progress !== "object" || progress === null || !("idleCalls" in progress) || !("turns" in progress)) {
            throw new Error("The scheduler fixture did not return progress counts");
        }

        expect(progress.turns).toBeGreaterThan(20);
        expect(progress.idleCalls).toBeGreaterThan(Number(progress.turns) * (name === "libuv" ? 10 : 0.25));
    });

    test("gives idle GLib work turns while JavaScript above idle priority is ready on every turn", async ({
        signal,
    }) => {
        const progress: unknown = JSON.parse(await runFixture(signal, "idle-behind-redraw"));

        if (typeof progress !== "object" || progress === null || !("idleCalls" in progress) || !("turns" in progress)) {
            throw new Error("The scheduler fixture did not return progress counts");
        }

        expect(progress.idleCalls).toBeGreaterThan(Number(progress.turns));
    });

    test("gives GLib a dispatch round on each turn while a JavaScript loop keeps the event loop busy", async ({
        signal,
    }) => {
        const progress: unknown = JSON.parse(await runFixture(signal, "busy-rounds"));

        if (typeof progress !== "object" || progress === null || !("redraws" in progress) || !("turns" in progress)) {
            throw new Error("The scheduler fixture did not return progress counts");
        }

        expect(progress.redraws).toBeGreaterThan(Number(progress.turns) * 0.75);
    });

    test.for([
        {
            mode: "timeout",
            title: "dispatches idle and delayed GLib sources",
            output: '["idle","timeout"]',
        },
        {
            mode: "idle-behind-frame",
            title: "runs idle GLib work behind a frame that spends the dispatch budget on every turn",
            output: "true",
        },
        {
            mode: "idle-behind-input",
            title: "runs idle GLib work while a descriptor that takes the dispatch budget to handle stays ready",
            output: "true",
        },
        {
            mode: "continued",
            title: "keeps dispatching a source that stays ready across rounds while only keep-alive holds the process",
            output: "50",
        },
        {
            mode: "late",
            title: "dispatches a source that a JavaScript timer attaches while GLib waits",
            output: "DISPATCHED",
        },
        {
            mode: "microtasks",
            title: "runs the microtasks a source queues before the next main-loop iteration",
            output: '["first","microtask","chained","second"]',
        },
        {
            mode: "throwing",
            title: "keeps dispatching GLib sources after one throws to an uncaught exception listener",
            output: '{"events":["first","second"],"errors":["first failed"]}',
        },
        {
            mode: "quit",
            title: "quits safely from inside a GLib dispatch",
            output: "QUIT",
        },
        {
            mode: "descriptors",
            title: "tracks removed, reused, closed, unwatchable, and duplicated descriptors",
            output: '["first","reused","closed","unwatchable","duplicated"]',
        },
        {
            mode: "workers",
            title: "rejects competing workers and reacquires the context after termination",
            output: "REACQUIRED",
        },
        {
            mode: "invalid-budget",
            title: "rejects invalid budgets before acquiring the context",
            output: "REJECTED",
        },
    ])("the scheduler $title", async ({ mode, output }, { signal }) => {
        expect(await runFixture(signal, mode)).toBe(output);
    });
});
