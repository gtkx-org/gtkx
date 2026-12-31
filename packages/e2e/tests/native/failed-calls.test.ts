import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { alloc, type Descriptor, getHandle, isNativeHandleAlive, t, wrapHandle } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { didSettle, drainGC, expectReleased } from "./helpers/memory.js";

type Handler = (text: string) => number;
type Ownership = "borrowed" | "full";
type CallArgs = Exclude<Parameters<typeof t.fn>[2], () => unknown>["args"];

const directory = mkdtempSync(join(tmpdir(), "gtkx-failed-calls-"));
const library = join(directory, "libgtkx-failed-calls.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const FALLBACK = -7;
const POINTER_SIZE = 8;
const GLIB = "libgobject-2.0.so.0,libglib-2.0.so.0";

const values: [string, (ownership: Ownership) => Descriptor][] = [
    ["a text", (ownership) => t.string(ownership)],
    ["an object", (ownership) => t.object(ownership)],
    [
        "a boxed value",
        (ownership) => t.boxed("GDateTime", { ownership, sharedLibrary: GLIB, getTypeFnName: "g_date_time_get_type" }),
    ],
    [
        "a variant",
        (ownership) => t.fundamental(GLIB, "g_variant_ref", "g_variant_unref", { ownership, typeName: "GVariant" }),
    ],
    ["bytes", (ownership) => t.boxed("GBytes", { ownership, sharedLibrary: GLIB, getTypeFnName: "g_bytes_get_type" })],
    ["a text array", (ownership) => t.array(t.string(ownership), "array", ownership, { isZeroTerminated: true })],
    ["a list", (ownership) => t.list(t.string(ownership), ownership)],
    ["a pointer array", (ownership) => t.ptrArray(t.string(ownership), ownership)],
    ["a sized byte array", (ownership) => t.sizedArray(t.uint8, 1, ownership)],
];

const UNSET = values.length;

const cases = values.flatMap(([name, describe], kind) =>
    (["borrowed", "full"] as const).map((ownership) => ({ name, ownership, kind, type: describe(ownership) })),
);

const numbers: [string, number, Descriptor][] = [
    ["a 64-bit number", 8, t.uint64],
    ["a character", 4, t.unichar],
];

const failingCall = (symbol: string, args: CallArgs, returns: Descriptor = t.boolean) =>
    t.fn(library, symbol, { args, returns, canThrow: true });

const filled = (type: Descriptor) => ({ type, direction: "out", isCallerAllocated: true }) as const;

const failedCall = (symbol: string) =>
    t.fn(library, symbol, {
        args: [
            {
                type: t.callback([t.string("full"), t.buffer], t.int32, {
                    scope: "async",
                    hasUserData: true,
                    userDataIndex: 1,
                    fallbackReturn: FALLBACK,
                }),
            },
        ],
        returns: t.boolean,
        canThrow: true,
    }) as (handler: Handler) => boolean;

class Holder {}
class Cursor {}

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/failed-calls.c"),
    "-o",
    library,
    ...compileFlags,
]);

beforeAll(() => {
    GLib.logSetAlwaysFatal(GLib.LogLevelFlags.LEVEL_CRITICAL);
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const dropAndFail = failedCall("gtkx_failed_call_drop");
const runAndFail = failedCall("gtkx_failed_call_run");
const keepAndFail = failedCall("gtkx_failed_call_keep");
const runKept = t.bind(library, "gtkx_failed_call_run_kept", [], t.int32);

test("a call that fails with an error releases a callback that runs once and has not run", async () => {
    await expectReleased(() => {
        const handler: Handler = () => 1;
        expect(() => dropAndFail(handler)).toThrow(GLib.Error);

        return [handler];
    });
});

test("a callback that runs once and runs before its call fails runs once and is released", async () => {
    const texts: string[] = [];

    await expectReleased(() => {
        const handler: Handler = (text) => texts.push(text);
        expect(() => runAndFail(handler)).toThrow(GLib.Error);

        return [handler];
    });

    expect(texts).toEqual(["ran"]);
});

test("a callback that runs once, kept by a call that fails, does nothing when C calls it later", async () => {
    const texts: string[] = [];

    await expectReleased(() => {
        const handler: Handler = (text) => texts.push(text);
        expect(() => keepAndFail(handler)).toThrow(GLib.Error);

        return [handler];
    });

    expect(runKept()).toBe(FALLBACK);
    expect(texts).toEqual([]);
});

test.each(cases)("a call that fails throws its error when its result is $name and $ownership", ({ kind, type }) => {
    const call = failingCall(
        "gtkx_failed_call_return",
        [{ type: t.int32 }, { type: t.uint64, direction: "out", isConsumed: true }],
        type,
    );

    expect(() => call(kind)).toThrow(GLib.Error);
    expect(() => call(UNSET)).toThrow(GLib.Error);
});

test.each(cases)("a call that fails throws its error when its output is $name and $ownership", ({ kind, type }) => {
    const call = failingCall("gtkx_failed_call_output", [
        { type: t.int32 },
        { type: t.uint64, direction: "out", isConsumed: true },
        { type, direction: "out" },
    ]);

    expect(() => call(kind)).toThrow(GLib.Error);
    expect(() => call(UNSET)).toThrow(GLib.Error);
});

test.each(numbers)("a call that fails throws its error when its result or output is %s", (_, size, type) => {
    const returnNumber = failingCall("gtkx_failed_call_return_number", [], type);
    const outputNumber = failingCall("gtkx_failed_call_output_number", [{ type: t.int32 }, { type, direction: "out" }]);
    expect(() => returnNumber()).toThrow(GLib.Error);
    expect(() => outputNumber(size)).toThrow(GLib.Error);
});

test("a struct a failed call was to fill is released without its free method", async () => {
    const holder = t.struct("borrowed", {
        size: POINTER_SIZE,
        sharedLibrary: library,
        freeFnName: "gtkx_failed_call_holder_free",
    });

    const fill = failingCall("gtkx_failed_call_fill_holder", [{ type: t.boolean }, filled(holder)]);
    const holdersFreed = t.bind(library, "gtkx_failed_call_holders_freed", [], t.int32);

    await expectReleased(() => {
        const unfilled = wrapHandle(alloc(POINTER_SIZE, undefined, true), Holder);
        const refilled = wrapHandle(alloc(POINTER_SIZE, undefined, true), Holder);
        fill(false, refilled);
        expect(() => fill(true, unfilled)).toThrow(GLib.Error);
        expect(() => fill(true, refilled)).toThrow(GLib.Error);

        return [unfilled, refilled];
    });

    expect(holdersFreed()).toBe(0);
});

test("a value a failed call was to fill is released without its contents", async () => {
    const fill = failingCall("gtkx_failed_call_fill_value", [
        filled(t.boxed("GValue", { sharedLibrary: GLIB, getTypeFnName: "g_value_get_type", size: 24 })),
    ]);

    await expectReleased(() => {
        const value = new GObject.Value();
        expect(() => fill(value)).toThrow(GLib.Error);

        return [value];
    });
});

test("a struct a failed call was to fill keeps the object the call received alive until both are dropped", async () => {
    const fill = failingCall("gtkx_failed_call_fill_cursor", [
        { type: t.object() },
        filled(t.struct("borrowed", { size: POINTER_SIZE })),
    ]);

    const { object, retained } = (() => {
        const target = new GObject.Object();
        const cursor = wrapHandle(alloc(POINTER_SIZE, undefined, true), Cursor);
        expect(() => fill(target, cursor)).toThrow(GLib.Error);

        return { object: getHandle(target), retained: new Set([cursor]) };
    })();

    await drainGC(6);
    expect(isNativeHandleAlive(object)).toBe(true);
    retained.clear();
    expect(await didSettle(() => !isNativeHandleAlive(object))).toBe(true);
});
