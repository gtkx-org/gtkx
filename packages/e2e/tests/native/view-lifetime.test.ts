import * as GLib from "@gtkx/gi/glib";
import { t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MessageChannel, receiveMessageOnPort } from "node:worker_threads";
import { afterAll, describe, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-view-lifetime-"));
const library = join(directory, "libgtkx-view-lifetime.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const LENGTH = 4096;

const ones = (): Uint8Array<ArrayBuffer> => new Uint8Array(LENGTH).fill(1);

const resizableOnes = (): Uint8Array<ArrayBuffer> => {
    const view = new Uint8Array(new ArrayBuffer(LENGTH, { maxByteLength: LENGTH * 2 }));
    view.fill(1);

    return view;
};

const overwrite = (buffer: ArrayBuffer): void => {
    new Uint8Array(buffer).fill(9);
};

const transferThroughPort = (buffer: ArrayBuffer): ArrayBuffer => {
    const { port1, port2 } = new MessageChannel();
    port1.postMessage(buffer, [buffer]);
    const received = receiveMessageOnPort(port2);
    port1.close();
    port2.close();

    if (received === undefined) {
        throw new Error("The port received no message");
    }

    return received.message as ArrayBuffer;
};

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/view-lifetime.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const hook = t.callback([], t.void, { scope: "call" });
const sumAfterHook = t.bind(library, "gtkx_view_sum_after_hook", [t.buffer, t.uint64, hook], t.uint32);

const sumArrayAfterHook = t.bind(
    library,
    "gtkx_view_sum_after_hook",
    [t.fixedArray(t.uint8, LENGTH, "borrowed"), t.uint64, hook],
    t.uint32,
);

const sumWithItems = t.bind(
    library,
    "gtkx_view_sum_with_items",
    [t.buffer, t.uint64, t.fixedArray(t.buffer, 1, "borrowed")],
    t.uint32,
);

const sumAfterLog = t.bind(library, "gtkx_view_sum_after_log", [t.buffer, t.uint64], t.uint32);
const fillAfterHook = t.bind(library, "gtkx_view_fill_after_hook", [t.buffer, t.uint64, t.uint8, hook], t.void);

const sumReturnedArray = t.bind(
    library,
    "gtkx_view_sum_returned",
    [t.callback([], t.fixedArray(t.uint8, LENGTH, "borrowed", { isBytes: true }), { scope: "call" }), t.uint64, hook],
    t.uint32,
);

const sumReturnedBuffer = t.bind(
    library,
    "gtkx_view_sum_returned",
    [t.callback([], t.buffer, { scope: "call" }), t.uint64, hook],
    t.uint32,
);

describe("a view a callback detaches or shrinks while the call holds it", () => {
    test.each<[string, () => Uint8Array<ArrayBuffer>, (buffer: ArrayBuffer) => void]>([
        ["transferred in place", ones, (buffer) => overwrite(buffer.transfer())],
        ["transferred to a new length", ones, (buffer) => void buffer.transfer(16)],
        [
            "transferred by structuredClone",
            ones,
            (buffer) => overwrite(structuredClone(buffer, { transfer: [buffer] })),
        ],
        ["transferred through a message port", ones, (buffer) => overwrite(transferThroughPort(buffer))],
        ["resized to nothing", resizableOnes, (buffer) => buffer.resize(0)],
    ])("%s leaves C reading the bytes it held when the call started", (_, create, detach) => {
        const view = create();

        const sum = sumAfterHook(view, view.length, () => {
            detach(view.buffer);
            globalThis.gc?.();
        });

        expect(sum).toBe(LENGTH);
    });

    test("an array argument leaves C reading the bytes it held when the call started", () => {
        const view = ones();

        const sum = sumArrayAfterHook(view, view.length, () => {
            view.buffer.transfer(16);
        });

        expect(sum).toBe(LENGTH);
    });
});

test("a view an element getter of a later argument detaches makes the call throw before C runs", () => {
    const view = ones();
    const items: null[] = [];

    Object.defineProperty(items, 0, {
        enumerable: true,
        get: () => {
            view.buffer.transfer(16);

            return null;
        },
    });

    expect(() => sumWithItems(view, view.length, items)).toThrow();
});

describe("a view C writes into while a callback runs", () => {
    test("receives the bytes C wrote and keeps the bytes the callback wrote elsewhere", () => {
        const view = new Uint8Array(LENGTH);

        fillAfterHook(view, LENGTH / 2, 7, () => {
            view[LENGTH - 1] = 3;
        });

        expect(view[0]).toBe(7);
        expect(view[LENGTH / 2 - 1]).toBe(7);
        expect(view[LENGTH / 2]).toBe(0);
        expect(view[LENGTH - 1]).toBe(3);
    });

    test("makes the call throw once C returns when the callback detached it", () => {
        const view = new Uint8Array(LENGTH);

        expect(() =>
            fillAfterHook(view, view.length, 7, () => {
                view.buffer.transfer(16);
            }),
        ).toThrow();
    });

    test("makes the call throw once C returns when the callback shrank it", () => {
        const view = resizableOnes();

        expect(() =>
            fillAfterHook(view, LENGTH, 7, () => {
                view.buffer.resize(16);
            }),
        ).toThrow();

        expect(view.length).toBe(16);
    });

    test("of a growable SharedArrayBuffer is written directly while the callback grows it", () => {
        const buffer = new SharedArrayBuffer(LENGTH, { maxByteLength: LENGTH * 2 });
        const view = new Uint8Array(buffer);
        let seen = -1;

        fillAfterHook(view, LENGTH, 7, () => {
            buffer.grow(LENGTH * 2);
            view[0] = 5;
            seen = view.length;
        });

        expect(seen).toBe(LENGTH * 2);
        expect(view[0]).toBe(7);
        expect(view[LENGTH - 1]).toBe(7);
        expect(view[LENGTH]).toBe(0);
    });
});

test("a callback C invokes while it reads a view directly does not run, and the call throws", () => {
    const view = ones();
    let ran = false;

    const handler = GLib.logSetHandler("GtkxView", GLib.LogLevelFlags.LEVEL_MESSAGE, () => {
        ran = true;
        view.buffer.transfer(16);
    });

    try {
        expect(() => sumAfterLog(view, view.length)).toThrow();
    } finally {
        GLib.logRemoveHandler("GtkxView", handler);
    }

    expect(ran).toBe(false);
    expect(view.buffer.detached).toBe(false);
});

describe("a typed array a callback returns", () => {
    test.each<[string, (view: Uint8Array<ArrayBuffer>) => void]>([
        ["mutates later", (view) => view.fill(2)],
        ["detaches later", (view) => void view.buffer.transfer(16)],
        ["drops later", () => globalThis.gc?.()],
    ])("is not what C reads when JavaScript %s", (_, after) => {
        let produced: Uint8Array<ArrayBuffer> | undefined = ones();

        const sum = sumReturnedArray(
            () => produced,
            LENGTH,
            () => {
                if (produced !== undefined) {
                    after(produced);
                }

                produced = undefined;
                globalThis.gc?.();
            },
        );

        expect(sum).toBe(LENGTH);
    });

    test("of the wrong length makes the call throw", () => {
        expect(() =>
            sumReturnedArray(
                () => new Uint8Array(3),
                LENGTH,
                () => {},
            ),
        ).toThrow();
    });

    test("as a pointer makes the call throw", () => {
        const produced = ones();

        expect(() =>
            sumReturnedBuffer(
                () => produced,
                LENGTH,
                () => produced.fill(2),
            ),
        ).toThrow();
    });
});
