import assert from "node:assert/strict";
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { Socket } from "node:net";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

const mode = isMainThread ? process.argv[2] : "workers";

const runtime = async () => {
    const { keepAlive, t } = await import("@gtkx/runtime/internal");
    const { quit } = await import("@gtkx/runtime");
    const callback = t.callback([t.buffer], t.boolean, {
        hasUserData: true,
        hasDestroy: true,
        userDataIndex: 0,
    });
    const idle = t.bind("libglib-2.0.so.0", "g_idle_add_full", [t.int32, callback], t.uint32);
    const timeout = t.bind("libglib-2.0.so.0", "g_timeout_add_full", [t.int32, t.uint32, callback], t.uint32);
    const remove = t.bind("libglib-2.0.so.0", "g_source_remove", [t.uint32], t.boolean);

    keepAlive(true);
    return { quit, t, idle, timeout, remove };
};

const nextTurn = async (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const waitUntil = async (predicate: () => boolean): Promise<void> => {
    const deadline = performance.now() + 2_000;
    while (!predicate()) {
        assert(performance.now() < deadline, "A GLib source failed to dispatch");
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
};

const completion = (): { promise: Promise<void>; resolve: () => void } => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const watchdog = setTimeout(() => reject(new Error("A GLib source failed to wake the event loop")), 2_000);
    return { promise: promise.finally(() => clearTimeout(watchdog)), resolve };
};

const runBudget = async (): Promise<void> => {
    const { init } = await import("@gtkx/native");
    init(Number(process.argv[3]));
    const { idle, remove, quit } = await runtime();
    const firstRound = completion();
    const measured = completion();
    let calls = 0;
    let firstTurnCalls = 0;
    let measuredCalls = Number.POSITIVE_INFINITY;
    let turn = 0;
    let lastCallTurn = -1;
    let callsThisTurn = 0;
    let mostCallsPerTurn = 0;
    const nextJavaScriptTurn = (): void => {
        turn += 1;
        if (turn === 1) {
            firstTurnCalls = calls;
            measuredCalls = calls + 100;
            firstRound.resolve();
        }
        if (calls < measuredCalls) {
            setImmediate(nextJavaScriptTurn);
        }
    };
    const source = idle(0, () => {
        calls += 1;
        if (calls === 1) {
            setImmediate(nextJavaScriptTurn);
        }
        if (calls <= measuredCalls) {
            callsThisTurn = turn === lastCallTurn ? callsThisTurn + 1 : 1;
            lastCallTurn = turn;
            mostCallsPerTurn = Math.max(mostCallsPerTurn, callsThisTurn);
        }
        if (calls >= measuredCalls) {
            measured.resolve();
        }
        let now = performance.now();
        const end = now + 0.5;
        while (now < end) {
            now = performance.now();
        }
        return true;
    });
    await firstRound.promise;
    await measured.promise;
    let timers = 0;
    await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
            timers += 1;
            if (timers === 3) {
                clearInterval(timer);
                resolve();
            }
        }, 5);
    });
    assert(calls > firstTurnCalls);
    assert.equal(remove(source), true);
    quit();
    process.stdout.write(JSON.stringify({ mostCallsPerTurn, timers }));
};

const runContinued = async (): Promise<void> => {
    const { init } = await import("@gtkx/native");
    init(0.1);
    const { idle, quit } = await runtime();
    const done = completion();
    let calls = 0;
    idle(0, () => {
        calls += 1;
        let now = performance.now();
        const end = now + 0.5;
        while (now < end) {
            now = performance.now();
        }
        if (calls < 50) {
            return true;
        }
        done.resolve();
        return false;
    });
    await done.promise;
    quit();
    process.stdout.write(String(calls));
};

const runTimeout = async (): Promise<void> => {
    const { idle, timeout, quit } = await runtime();
    const events: string[] = [];
    const done = completion();
    idle(0, () => {
        events.push("idle");
        return false;
    });
    timeout(0, 20, () => {
        events.push("timeout");
        done.resolve();
        return false;
    });
    await done.promise;
    quit();
    process.stdout.write(JSON.stringify(events));
};

const runLate = async (): Promise<void> => {
    const { idle, quit } = await runtime();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const done = completion();
    setTimeout(() => {
        idle(0, () => {
            done.resolve();
            return false;
        });
    }, 0);
    await done.promise;
    quit();
    process.stdout.write("DISPATCHED");
};

const runIdleTurns = async (): Promise<void> => {
    const { idle, remove, quit } = await runtime();
    const windowMs = 300;
    const countTurns = async (): Promise<number> => {
        let turns = 0;
        let counting = true;
        const turn = (): void => {
            turns += 1;
            if (counting) setImmediate(turn);
        };
        setImmediate(turn);
        await new Promise((resolve) => setTimeout(resolve, windowMs));
        counting = false;
        return turns;
    };
    const source = idle(200, () => true);
    const busy = await countTurns();
    assert.equal(remove(source), true);
    quit();
    process.stdout.write(JSON.stringify({ busy, windowMs }));
};

const runIdleProgress = async (): Promise<void> => {
    const { idle, remove, quit } = await runtime();
    let idleCalls = 0;
    let turns = 0;
    let running = true;
    const source = idle(200, () => {
        idleCalls += 1;
        return true;
    });
    const turn = (): void => {
        turns += 1;
        let now = performance.now();
        const end = now + 2;
        while (now < end) {
            now = performance.now();
        }
        if (running) setImmediate(turn);
    };
    setImmediate(turn);
    await new Promise((resolve) => setTimeout(resolve, 600));
    running = false;
    assert.equal(remove(source), true);
    quit();
    process.stdout.write(JSON.stringify({ idleCalls, turns }));
};

const runIdleBehindRedraw = async (): Promise<void> => {
    const { idle, timeout, remove, quit } = await runtime();
    let idleCalls = 0;
    let turns = 0;
    let running = true;
    const redraw = timeout(120, 10, () => true);
    const source = idle(200, () => {
        idleCalls += 1;
        return true;
    });
    const turn = (): void => {
        turns += 1;
        let now = performance.now();
        const end = now + 20;
        while (now < end) {
            now = performance.now();
        }
        if (running) setImmediate(turn);
    };
    setImmediate(turn);
    await new Promise((resolve) => setTimeout(resolve, 600));
    running = false;
    assert.equal(remove(redraw), true);
    assert.equal(remove(source), true);
    quit();
    process.stdout.write(JSON.stringify({ idleCalls, turns }));
};

const spendDispatchBudget = (): void => {
    let now = performance.now();
    const end = now + 5;
    while (now < end) {
        now = performance.now();
    }
};

const runIdleBehindFrame = async (): Promise<void> => {
    const { idle, quit } = await runtime();
    let didRunIdleWork = false;
    idle(200, () => {
        didRunIdleWork = true;
        return false;
    });
    for (let turn = 0; turn < 50; turn += 1) {
        idle(120, () => {
            spendDispatchBudget();
            return false;
        });
        await nextTurn();
    }
    quit();
    process.stdout.write(String(didRunIdleWork));
};

const runIdleBehindInput = async (): Promise<void> => {
    const { t, idle, remove, quit } = await runtime();
    const callback = t.callback([t.int32, t.uint32, t.buffer], t.boolean, {
        hasUserData: true,
        hasDestroy: true,
        userDataIndex: 2,
    });
    const watch = t.bind("libglib-2.0.so.0", "g_unix_fd_add_full", [t.int32, t.int32, t.uint32, callback], t.uint32);
    const pipe = t.bind("libc.so.6", "pipe", [t.buffer], t.int32);
    const descriptors = new Int32Array(2);
    assert.equal(pipe(descriptors), 0);
    const [input, output] = descriptors;
    assert(input !== undefined && output !== undefined);
    writeSync(output, Buffer.from("a"));
    let didRunIdleWork = false;
    const source = watch(0, input, 1, () => {
        spendDispatchBudget();
        return true;
    });
    idle(200, () => {
        didRunIdleWork = true;
        return false;
    });
    for (let turn = 0; turn < 50; turn += 1) {
        await nextTurn();
    }
    assert.equal(remove(source), true);
    closeSync(input);
    closeSync(output);
    quit();
    process.stdout.write(String(didRunIdleWork));
};

const runBusyRounds = async (): Promise<void> => {
    const { timeout, remove, quit } = await runtime();
    let redraws = 0;
    let turns = 0;
    let running = true;
    const redraw = timeout(120, 5, () => {
        redraws += 1;
        return true;
    });
    const turn = (): void => {
        turns += 1;
        let now = performance.now();
        const end = now + 20;
        while (now < end) {
            now = performance.now();
        }
        if (running) setImmediate(turn);
    };
    setImmediate(turn);
    await new Promise((resolve) => setTimeout(resolve, 600));
    running = false;
    assert.equal(remove(redraw), true);
    quit();
    process.stdout.write(JSON.stringify({ redraws, turns }));
};

const runMicrotasks = async (): Promise<void> => {
    const { idle, quit } = await runtime();
    const events: string[] = [];
    const done = completion();
    idle(-100, () => {
        events.push("first");
        queueMicrotask(() => {
            events.push("microtask");
            queueMicrotask(() => events.push("chained"));
        });
        return false;
    });
    idle(0, () => {
        events.push("second");
        done.resolve();
        return false;
    });
    await done.promise;
    quit();
    process.stdout.write(JSON.stringify(events));
};

const runThrowing = async (): Promise<void> => {
    const { idle, quit } = await runtime();
    const errors: string[] = [];
    process.on("uncaughtException", (error) => {
        errors.push(error.message);
    });
    const events: string[] = [];
    const done = completion();
    idle(0, () => {
        events.push("first");
        throw new Error("first failed");
    });
    idle(0, () => {
        events.push("second");
        done.resolve();
        return false;
    });
    await done.promise;
    quit();
    process.stdout.write(JSON.stringify({ events, errors }));
};

const runQuit = async (): Promise<void> => {
    const { idle, quit } = await runtime();
    let calls = 0;
    idle(0, () => {
        calls += 1;
        quit();
        return false;
    });
    await waitUntil(() => calls === 1);
    await nextTurn();
    assert.equal(calls, 1);
    process.stdout.write("QUIT");
};

const runDescriptors = async (): Promise<void> => {
    const { t, remove, quit } = await runtime();
    const callback = t.callback([t.int32, t.uint32, t.buffer], t.boolean, {
        hasUserData: true,
        hasDestroy: true,
        userDataIndex: 2,
    });
    const watch = t.bind("libglib-2.0.so.0", "g_unix_fd_add_full", [t.int32, t.int32, t.uint32, callback], t.uint32);
    const pipe = t.bind("libc.so.6", "pipe", [t.buffer], t.int32);
    const duplicate = t.bind("libc.so.6", "dup2", [t.int32, t.int32], t.int32);
    const moveAbove = t.bind("libc.so.6", "fcntl", [t.int32, t.int32, t.int32], t.int32);
    const copyDescriptor = t.bind("libc.so.6", "dup", [t.int32], t.int32);
    const descriptors = new Int32Array(2);
    const createPipe = (): { input: number; output: number } => {
        assert.equal(pipe(descriptors), 0);
        const [input, output] = descriptors;
        assert(input !== undefined && output !== undefined);
        return { input, output };
    };
    const events: string[] = [];
    const produce = async (fd: number, done: Promise<void>): Promise<void> => {
        const source = `import { workerData } from "node:worker_threads";
            import { writeSync } from "node:fs";
            setInterval(() => {}, 1000);
            setTimeout(() => writeSync(workerData, Buffer.from("a")), 100);`;
        const producer = new Worker(
            new URL(`data:text/javascript,${encodeURIComponent(source)}`),
            { workerData: fd },
        );
        try {
            await done;
        } finally {
            await producer.terminate();
        }
    };
    let { input, output } = createPipe();
    const firstInput = input;
    const first = completion();
    const source = watch(0, input, 1, () => {
        readSync(input, Buffer.alloc(1), 0, 1, null);
        events.push("first");
        first.resolve();
        return true;
    });
    await nextTurn();
    await produce(output, first.promise);
    assert.equal(remove(source), true);
    closeSync(input);
    closeSync(output);
    ({ input, output } = createPipe());
    if (input !== firstInput) {
        const moved = moveAbove(output, 1030, firstInput + 1);
        assert(typeof moved === "number" && moved >= 0);
        closeSync(output);
        output = moved;
        assert.equal(duplicate(input, firstInput), firstInput);
        closeSync(input);
        input = firstInput;
    }
    assert.equal(input, firstInput);
    const reused = completion();
    watch(0, input, 1, () => {
        readSync(input, Buffer.alloc(1), 0, 1, null);
        events.push("reused");
        reused.resolve();
        return false;
    });
    await nextTurn();
    await produce(output, reused.promise);
    closeSync(input);
    closeSync(output);
    await nextTurn();
    ({ input, output } = createPipe());
    const closedSource = watch(0, input, 1, () => true);
    await nextTurn();
    closeSync(input);
    const nodePipe = createPipe();
    if (nodePipe.input !== input) {
        assert.equal(duplicate(nodePipe.input, input), input);
        closeSync(nodePipe.input);
    }
    const socket = new Socket({ fd: input, readable: true, writable: false });
    for (let round = 0; round < 3; round += 1) {
        const received = completion();
        socket.once("data", () => received.resolve());
        writeSync(nodePipe.output, "a");
        await received.promise;
    }
    assert.equal(remove(closedSource), true);
    socket.destroy();
    closeSync(nodePipe.output);
    closeSync(output);
    events.push("closed");
    await nextTurn();
    const regularFile = openSync(import.meta.filename, "r");
    const unwatchable = completion();
    let unwatchableCalls = 0;
    const unwatchableSource = watch(0, regularFile, 1, () => {
        unwatchableCalls += 1;
        unwatchable.resolve();
        return true;
    });
    await unwatchable.promise;
    await waitUntil(() => unwatchableCalls > 1);
    assert.equal(remove(unwatchableSource), true);
    events.push("unwatchable");
    closeSync(regularFile);
    ({ input, output } = createPipe());
    const copy = copyDescriptor(input);
    assert(typeof copy === "number" && copy >= 0);
    const duplicatedSource = watch(0, input, 1, () => true);
    await nextTurn();
    writeSync(output, "a");
    assert.equal(remove(duplicatedSource), true);
    closeSync(input);
    await nextTurn();
    const idleStart = performance.eventLoopUtilization();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const { utilization } = performance.eventLoopUtilization(idleStart);
    closeSync(copy);
    closeSync(output);
    assert(utilization < 0.5, "A closed duplicated descriptor kept the event loop busy");
    events.push("duplicated");
    quit();
    process.stdout.write(JSON.stringify(events));
};

const runWorkers = async (): Promise<void> => {
    if (!isMainThread) {
        try {
            const { timeout } = await runtime();
            timeout(0, 10, () => {
                parentPort?.postMessage("READY");
                return false;
            });
        } catch (error) {
            parentPort?.postMessage(error instanceof Error ? error.message : String(error));
        }
        return;
    }
    const start = async (): Promise<{ worker: Worker; message: unknown }> => {
        const worker = new Worker(new URL(import.meta.url));
        const message = await new Promise<unknown>((resolve, reject) => {
            worker.once("message", resolve);
            worker.once("error", reject);
            worker.once("exit", (code) => reject(new Error(`Worker exited before initialization: ${String(code)}`)));
        });
        return { worker, message };
    };
    const first = await start();
    assert.equal(first.message, "READY");
    const competing = await start();
    assert.equal(typeof competing.message, "string");
    assert.notEqual(competing.message, "READY");
    await competing.worker.terminate();
    await first.worker.terminate();
    const replacement = await start();
    assert.equal(replacement.message, "READY");
    await replacement.worker.terminate();
    process.stdout.write("REACQUIRED");
};

if (mode === "budget") {
    await runBudget();
} else if (mode === "continued") {
    await runContinued();
} else if (mode === "timeout") {
    await runTimeout();
} else if (mode === "late") {
    await runLate();
} else if (mode === "idle-turns") {
    await runIdleTurns();
} else if (mode === "idle-progress") {
    await runIdleProgress();
} else if (mode === "idle-behind-redraw") {
    await runIdleBehindRedraw();
} else if (mode === "idle-behind-frame") {
    await runIdleBehindFrame();
} else if (mode === "idle-behind-input") {
    await runIdleBehindInput();
} else if (mode === "busy-rounds") {
    await runBusyRounds();
} else if (mode === "microtasks") {
    await runMicrotasks();
} else if (mode === "throwing") {
    await runThrowing();
} else if (mode === "quit") {
    await runQuit();
} else if (mode === "descriptors") {
    await runDescriptors();
} else if (mode === "workers") {
    await runWorkers();
} else if (mode === "invalid-budget") {
    const { init } = await import("@gtkx/native");
    for (const budget of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE]) {
        assert.throws(() => init(budget));
    }
    const { quit } = await runtime();
    quit();
    process.stdout.write("REJECTED");
} else {
    throw new Error(`Unknown scheduler fixture mode: ${String(mode)}`);
}
