import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { registerClass } from "@gtkx/runtime";
import { getHandle, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { createTypeNameFactory } from "../helpers/unique-name.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-fibers-"));
const library = join(directory, "libgtkx-fibers.so");
const FALLBACK = -7;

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
    join(import.meta.dirname, "fixtures/fibers.c"),
    "-o",
    library,
    ...execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], { encoding: "utf8" })
        .trim()
        .split(/\s+/),
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const ClosableStream = registerClass(Stream, { typeName: createTypeNameFactory("Fibers")("GtkxFiberStream") });

const callOnFiber = t.fn(library, "gtkx_fiber_call", {
    args: [
        {
            type: t.callback([t.int32, t.buffer], t.int32, {
                scope: "call",
                hasUserData: true,
                userDataArgIndex: 1,
                userDataIndex: 1,
                fallbackReturn: FALLBACK,
            }),
        },
    ],
    returns: t.int32,
}) as (callback: (value: number) => number) => number;

const activateOnFiber = t.bind(library, "gtkx_fiber_activate", [t.object()], t.void);
const closeOnFiber = t.bind(library, "gtkx_fiber_close", [t.object()], t.boolean);
const logOnFiber = t.bind(library, "gtkx_fiber_log", [t.string()], t.void);

test("a callback called on a fiber is skipped with its fallback return", () => {
    let calls = 0;
    expect(callOnFiber(() => ++calls)).toBe(FALLBACK);
    expect(calls).toBe(0);
});

test("a signal handler is skipped when its signal is emitted on a fiber, and runs for a later emission", () => {
    const action = new Gio.SimpleAction({ name: "fiber" });
    let calls = 0;
    action.on("activate", () => calls++);
    activateOnFiber(getHandle(action));
    expect(calls).toBe(0);
    action.activate(null);
    expect(calls).toBe(1);
});

test("a virtual function called on a fiber gives its C caller an error, and runs when called again", () => {
    const failing = new ClosableStream();
    const closing = new ClosableStream();
    expect(closeOnFiber(getHandle(failing))).toBe(true);
    expect(failing.closes).toBe(0);
    expect(closing.close(null)).toBe(true);
    expect(closing.closes).toBe(1);
});

test("a message logged on a fiber goes to GLib's default writer instead of the JavaScript one", () => {
    const messages: string[] = [];

    GLib.logSetWriterFunc((_logLevel, fields) => {
        messages.push(new TextDecoder().decode(fields.MESSAGE ?? new Uint8Array()));

        return GLib.LogWriterOutput.HANDLED;
    });

    logOnFiber("logged on a fiber");

    GLib.logVariant(
        "GtkxFibers",
        GLib.LogLevelFlags.LEVEL_MESSAGE,
        new GLib.Variant("a{sv}", { MESSAGE: new GLib.Variant("s", "logged on the main stack") }),
    );

    GLib.logSetWriterDefault();
    expect(messages).toEqual(["logged on the main stack"]);
});
