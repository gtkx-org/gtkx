import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { disconnectSignal, registerClass } from "@gtkx/runtime";
import {
    connectSignal,
    type Descriptor,
    getHandle,
    getVfuncRegistry,
    registerWrapperClass,
    t,
} from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { createTypeNameFactory } from "../helpers/unique-name.js";
import { runFixture } from "./helpers/fixture-process.js";
import { didSettle, drainGC } from "./helpers/memory.js";

type Handler = (value: number) => [number, number];
type Job = unknown;

const directory = mkdtempSync(join(tmpdir(), "gtkx-foreign-thread-"));
const library = join(directory, "libgtkx-foreign-thread.so");

const compileFlags = execFileSync(
    resolveExecutable("pkg-config"),
    ["--cflags", "--libs", "gobject-2.0", "gstreamer-1.0"],
    {
        encoding: "utf8",
    },
)
    .trim()
    .split(/\s+/);

const glib = "libglib-2.0.so.0";
const gst = "libgstreamer-1.0.so.0";
const FALLBACK = -7;
const callbackOptions = { hasUserData: true, userDataArgIndex: 2, userDataIndex: 2, fallbackReturn: FALLBACK } as const;

const padFunction = (args: Descriptor[], returns: Descriptor, fallbackFnName: string, userDataArgIndex: number) =>
    t.callback([t.object(), t.object(), ...args], returns, {
        scope: "notified",
        hasUserData: true,
        userDataArgIndex,
        hasDestroy: true,
        destroyArgIndex: userDataArgIndex + 1,
        sharedLibrary: gst,
        fallbackFnName,
    });

const waitUntil = async (isSatisfied: () => boolean, timeout = 10_000): Promise<void> => {
    const deadline = Date.now() + timeout;

    while (!isSatisfied()) {
        if (Date.now() > deadline) {
            throw new Error("Timed out waiting for the foreign thread");
        }

        await new Promise((resolve) => setTimeout(resolve, 5));
    }
};

const finish = async (job: Job): Promise<{ result: number; doubled: number }> => {
    await waitUntil(() => isDone(job) as boolean);
    const outcome = { result: jobResult(job) as number, doubled: jobDoubled(job) as number };
    freeJob(job);

    return outcome;
};

const recordingHandler = (calls: { value: number; onMainThread: boolean }[]): Handler => {
    return (value) => {
        calls.push({ value, onMainThread: isMainThread() });

        return [value + 1, value * 2];
    };
};

class Emitter extends GObject.Object {}

class Stream extends Gio.OutputStream {
    closes = 0;

    protected override vfuncWriteFn(buffer: Uint8Array): number {
        return buffer.length;
    }

    protected override vfuncCloseFn(): boolean {
        this.closes++;

        return true;
    }
}

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/foreign-thread.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const notifiedCallback = t.callback([t.int32, t.ref(t.int32), t.buffer], t.int32, {
    ...callbackOptions,
    scope: "notified",
    hasDestroy: true,
    destroyArgIndex: 3,
});

const callCallback = t.callback([t.int32, t.ref(t.int32), t.buffer], t.int32, { ...callbackOptions, scope: "call" });

const startCall = t.fn(library, "gtkx_foreign_job_call", {
    args: [{ type: t.int32 }, { type: notifiedCallback }],
    returns: t.buffer,
}) as (value: number, handler: Handler) => Job;

const startFallible = t.fn(library, "gtkx_foreign_job_try", {
    args: [
        { type: t.int32 },
        {
            type: t.callback([t.int32, t.buffer], t.boolean, {
                hasUserData: true,
                userDataArgIndex: 2,
                userDataIndex: 1,
                scope: "notified",
                hasDestroy: true,
                destroyArgIndex: 3,
                canThrow: true,
            }),
        },
    ],
    returns: t.buffer,
}) as (value: number, handler: () => boolean) => Job;

const startEmission = t.bind(library, "gtkx_foreign_job_emit", [t.object(), t.int32], t.buffer);
const isDone = t.bind(library, "gtkx_foreign_job_is_done", [t.buffer], t.boolean);
const hold = t.bind(library, "gtkx_foreign_hold", [t.object()], t.void);
const releaseHeld = t.bind(library, "gtkx_foreign_release_held", [], t.void);
const jobResult = t.bind(library, "gtkx_foreign_job_result", [t.buffer], t.int32);
const jobDoubled = t.bind(library, "gtkx_foreign_job_doubled", [t.buffer], t.int32);
const jobFailed = t.bind(library, "gtkx_foreign_job_failed", [t.buffer], t.boolean);
const freeJob = t.bind(library, "gtkx_foreign_job_free", [t.buffer], t.void);

const callJoined = t.fn(library, "gtkx_foreign_call_joined", {
    args: [{ type: t.int32 }, { type: callCallback }, { type: t.int32, direction: "out" }],
    returns: t.int32,
}) as (value: number, handler: Handler) => [number, number];

const handedToken = t.boxed("GtkxForeignToken", {
    ownership: "full",
    sharedLibrary: library,
    getTypeFnName: "gtkx_foreign_token_get_type",
});

const filterJoined = t.fn(library, "gtkx_foreign_filter_joined", {
    args: [
        {
            type: t.callback([handedToken, handedToken, t.buffer], handedToken, {
                scope: "call",
                hasUserData: true,
                userDataArgIndex: 1,
                userDataIndex: 2,
                fallbackArgIndex: 1,
            }),
        },
    ],
    returns: t.int32,
}) as (filter: () => null) => number;

const owningCallback = t.callback(
    [
        t.object("full"),
        t.string("full"),
        t.boxed("GError", { ownership: "full", sharedLibrary: glib, getTypeFnName: "g_error_get_type" }),
        handedToken,
        t.array(t.object("full"), "gptrarray", "full"),
        t.sizedArray(t.string("full"), 6, "full"),
        t.int32,
        t.list(t.string(), "full"),
        t.hashTable(t.string(), t.string(), "full"),
        t.callback([t.int32, t.ref(t.int32), t.buffer], t.int32, {
            scope: "notified",
            hasUserData: true,
            userDataIndex: 2,
            hasDestroy: true,
        }),
        t.object(),
        t.buffer,
    ],
    t.void,
    { scope: "async", hasUserData: true, userDataIndex: 11 },
);

const startOwning = t.fn(library, "gtkx_foreign_owning_job", {
    args: [{ type: owningCallback }],
    returns: t.buffer,
}) as (handler: () => void) => Job;

const isOwningDone = t.bind(library, "gtkx_foreign_owning_job_is_done", [t.buffer], t.boolean);
const freeOwningJob = t.bind(library, "gtkx_foreign_owning_job_free", [t.buffer], t.uint32);
const released = t.bind(library, "gtkx_foreign_released", [], t.int32);

const startPadJob = t.fn(library, "gtkx_foreign_pad_job", {
    args: [
        {
            type: padFunction(
                [
                    t.boxed("GstEvent", {
                        ownership: "full",
                        sharedLibrary: gst,
                        getTypeFnName: "gst_event_get_type",
                        isRefCounted: true,
                    }),
                ],
                t.boolean,
                "gst_pad_event_default",
                1,
            ),
        },
        {
            type: padFunction(
                [
                    t.boxed("GstQuery", {
                        ownership: "borrowed",
                        sharedLibrary: gst,
                        getTypeFnName: "gst_query_get_type",
                        isRefCounted: true,
                        isWritableWhenUnique: true,
                    }),
                ],
                t.boolean,
                "gst_pad_query_default",
                4,
            ),
        },
        {
            type: padFunction(
                [],
                t.boxed("GstIterator", {
                    ownership: "full",
                    sharedLibrary: gst,
                    getTypeFnName: "gst_iterator_get_type",
                }),
                "gst_pad_iterate_internal_links_default",
                7,
            ),
        },
    ],
    returns: t.buffer,
}) as (event: () => boolean, query: () => boolean, links: () => null) => Job;

const isPadJobDone = t.bind(library, "gtkx_foreign_pad_job_is_done", [t.buffer], t.boolean);
const padJobFlow = t.bind(library, "gtkx_foreign_pad_job_flow", [t.buffer], t.int32);
const padJobAnswered = t.bind(library, "gtkx_foreign_pad_job_answered", [t.buffer], t.boolean);
const padJobDuration = t.bind(library, "gtkx_foreign_pad_job_duration", [t.buffer], t.int64);
const forwardedEvents = t.bind(library, "gtkx_foreign_forwarded_events", [], t.int32);
const forwardedBuffers = t.bind(library, "gtkx_foreign_forwarded_buffers", [], t.int32);
const freePadJob = t.bind(library, "gtkx_foreign_pad_job_free", [t.buffer], t.void);
const isMainThread = t.bind(library, "gtkx_foreign_thread_is_main", [], t.boolean) as () => boolean;
const sleepNatively = t.bind(library, "gtkx_foreign_sleep", [t.uint32], t.void);
const startLog = t.bind(library, "gtkx_foreign_log_start", [t.string()], t.buffer);
const joinLog = t.bind(library, "gtkx_foreign_log_join", [t.buffer], t.void);
const catchWarnings = t.bind(library, "gtkx_foreign_catch_warnings", [], t.void);
const caughtWarnings = t.bind(library, "gtkx_foreign_caught_warnings", [], t.int32);
const emitterType = t.bind(library, "gtkx_foreign_emitter_get_type", [], t.biguint64)() as bigint;

const ClosableStream = registerClass(Stream, { typeName: createTypeNameFactory("Foreign")("GtkxForeignStream") });
registerWrapperClass(Emitter, emitterType, getVfuncRegistry(GObject.Object));

const requestCallback = t.callback([t.object(), t.int32, t.void], t.int32, {
    scope: "notified",
    hasUserData: true,
    userDataIndex: 2,
    hasDestroy: true,
    destroyKind: "closureNotify",
    fallbackReturn: FALLBACK,
});

test("a callback called on another thread runs on the main thread and returns its result and output", async () => {
    const calls: { value: number; onMainThread: boolean }[] = [];
    const job = startCall(20, recordingHandler(calls));
    expect(await finish(job)).toEqual({ result: 21, doubled: 40 });
    expect(calls).toEqual([{ value: 20, onMainThread: true }]);
});

test("a signal emitted on another thread runs typed and untyped handlers on the main thread", async () => {
    const emitter = new Emitter();
    const calls: string[] = [];

    const typed = connectSignal(emitter, "request", {
        callback: requestCallback,
        handler: (value: unknown) => {
            calls.push(`typed ${String(value)} ${String(isMainThread())}`);

            return Number(value) * 3;
        },
        isAfter: false,
    });

    expect((await finish(startEmission(getHandle(emitter), 5))).result).toBe(15);
    disconnectSignal(emitter, typed);

    const untyped = GObject.signalConnectClosure(
        emitter,
        "request",
        (_instance: unknown, value: number) => {
            calls.push(`untyped ${String(value)} ${String(isMainThread())}`);

            return value * 4;
        },
        false,
    );

    expect((await finish(startEmission(getHandle(emitter), 6))).result).toBe(24);
    GObject.signalHandlerDisconnect(emitter, untyped);
    expect(calls).toEqual(["typed 5 true", "untyped 6 true"]);
});

test("a callback that throws on behalf of another thread gives the calling thread an error", async () => {
    const job = startFallible(1, () => {
        throw new Error("handler failed");
    });

    await waitUntil(() => isDone(job) as boolean);
    const outcome = { result: jobResult(job), failed: jobFailed(job) };
    freeJob(job);
    expect(outcome).toEqual({ result: 0, failed: true });
});

test("many threads calling at once each get their own result", async () => {
    const calls: { value: number; onMainThread: boolean }[] = [];
    const handler = recordingHandler(calls);
    const values = Array.from({ length: 16 }, (_, index) => index * 10);
    const outcomes = await Promise.all(values.map((value) => finish(startCall(value, handler))));
    expect(outcomes).toEqual(values.map((value) => ({ result: value + 1, doubled: value * 2 })));
    expect(calls.map((call) => call.value).toSorted((a, b) => a - b)).toEqual(values);
    expect(calls.every((call) => call.onMainThread)).toBe(true);
});

test("a call waits while the main thread runs JavaScript and runs once it is free", async () => {
    const calls: { value: number; onMainThread: boolean }[] = [];
    const job = startCall(3, recordingHandler(calls));
    const busyUntil = Date.now() + 300;
    let callsWhileBusy = 0;

    while (Date.now() < busyUntil) {
        callsWhileBusy = calls.length;
    }

    expect(callsWhileBusy).toBe(0);
    expect(await finish(job)).toEqual({ result: 4, doubled: 6 });
    expect(calls).toEqual([{ value: 3, onMainThread: true }]);
});

test("calls are skipped with their fallback return while the main thread stays inside one native call", async () => {
    catchWarnings();
    const emitter = new Emitter();
    let calls = 0;

    const handler = connectSignal(emitter, "request", {
        callback: requestCallback,
        handler: () => ++calls,
        isAfter: false,
    });

    const job = startCall(8, () => {
        calls++;

        return [9, 16];
    });

    const emission = startEmission(getHandle(emitter), 8);
    sleepNatively(1000);
    expect(await finish(job)).toEqual({ result: FALLBACK, doubled: 0 });
    expect((await finish(emission)).result).toBe(FALLBACK);
    expect(caughtWarnings()).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    disconnectSignal(emitter, handler);
    expect(calls).toBe(0);
});

test("a virtual function skipped on another thread fails with an error, and runs once the main thread is free", async () => {
    catchWarnings();
    const skipped = new ClosableStream();
    const closing = skipped.closeAsync(GLib.PRIORITY_DEFAULT);
    sleepNatively(1000);
    await expect(closing).rejects.toThrow();
    expect(caughtWarnings()).toBe(1);
    expect(skipped.closes).toBe(0);
    const closed = new ClosableStream();
    await closed.closeAsync(GLib.PRIORITY_DEFAULT);
    expect(closed.closes).toBe(1);
});

test("a call skipped on another thread releases what it was passed and leaves what it was lent", async () => {
    catchWarnings();
    let calls = 0;

    const job = startOwning(() => {
        calls++;
    });

    sleepNatively(1000);
    await waitUntil(() => isOwningDone(job) as boolean);
    const lentReferences = freeOwningJob(job);
    expect(caughtWarnings()).toBe(1);
    expect(calls).toBe(0);
    expect(released()).toBe(7);
    expect(lentReferences).toBe(1);
});

test("a skipped filter returns the argument that is its fallback and releases the other it was passed", () => {
    catchWarnings();
    let calls = 0;
    const passed = filterJoined(() => (calls++, null));
    expect(caughtWarnings()).toBe(1);
    expect(calls).toBe(0);
    expect(passed).toBe(7);
    expect(released()).toBe(2);
});

test("pad functions skipped on a streaming thread run the pad's defaults, so the stream and its queries continue", async () => {
    catchWarnings();
    let calls = 0;

    const job = startPadJob(
        () => (calls++, false),
        () => (calls++, false),
        () => (calls++, null),
    );

    sleepNatively(1000);
    await waitUntil(() => isPadJobDone(job) as boolean);

    const outcome = {
        flow: padJobFlow(job),
        events: forwardedEvents(),
        buffers: forwardedBuffers(),
        answered: padJobAnswered(job),
        duration: padJobDuration(job),
    };

    freePadJob(job);
    expect(caughtWarnings()).toBe(3);
    expect(calls).toBe(0);
    expect(outcome).toEqual({ flow: 0, events: 2, buffers: 1, answered: true, duration: 42 });
});

test("a call is skipped instead of deadlocking when the main thread waits for the calling thread", async () => {
    catchWarnings();
    let calls = 0;
    const started = performance.now();

    const outcome = callJoined(2, () => {
        calls++;

        return [3, 4];
    });

    expect(outcome).toEqual([FALLBACK, 0]);
    expect(caughtWarnings()).toBe(1);
    expect(performance.now() - started).toBeLessThan(5_000);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toBe(0);
});

test("a log handler runs on the main thread for a message logged on another thread while the main thread is free", async () => {
    const received: { domain: string | null; level: number; message: string; onMainThread: boolean }[] = [];

    const handler = GLib.logSetHandler("GtkxForeignLog", GLib.LogLevelFlags.LEVEL_WARNING, (domain, level, message) => {
        received.push({ domain, level, message, onMainThread: isMainThread() });
    });

    const thread = startLog("logged on another thread");
    await waitUntil(() => received.length > 0);
    joinLog(thread);
    GLib.logRemoveHandler("GtkxForeignLog", handler);

    expect(received).toEqual([
        {
            domain: "GtkxForeignLog",
            level: GLib.LogLevelFlags.LEVEL_WARNING,
            message: "logged on another thread",
            onMainThread: true,
        },
    ]);
});

test("a log handler skipped on another thread leaves its message to GLib's default handler", async () => {
    const run = await runFixture("log-handler.ts", [library]);
    expect({ code: run.code, signal: run.signal }).toEqual({ code: 0, signal: null });
    expect(JSON.parse(run.stdout)).toEqual({ calls: 0 });
    expect(run.stderr).toContain("logged on another thread while the main thread waits for it");
});

test("a fallback that the callback cannot return is rejected", () => {
    const bindWith = (callback: ReturnType<typeof t.callback>) =>
        t.bind(library, "gtkx_foreign_job_call", [t.int32, callback], t.buffer);

    expect(() => bindWith(t.callback([], t.float64, { scope: "call", fallbackReturn: 1 }))).toThrow();
    expect(() => bindWith(t.callback([], t.uint8, { scope: "call", fallbackReturn: 256 }))).toThrow();
    expect(() => bindWith(t.callback([handedToken], t.int32, { scope: "call", fallbackArgIndex: 0 }))).toThrow();
    expect(() => bindWith(t.callback([t.int32], handedToken, { scope: "call", fallbackArgIndex: 0 }))).toThrow();
    expect(() => bindWith(t.callback([handedToken], handedToken, { scope: "call", fallbackArgIndex: 1 }))).toThrow();
});

test("a retained wrapper is released once another thread lets go of its object", async () => {
    const wrapper = (() => {
        const object = new GObject.Object();
        object.connect("notify", () => undefined);
        hold(getHandle(object));

        return new WeakRef(object);
    })();

    await drainGC();
    expect(wrapper.deref()).toBeDefined();
    releaseHeld();
    expect(await didSettle(() => wrapper.deref() === undefined)).toBe(true);
});
