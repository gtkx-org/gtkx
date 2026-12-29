import * as GLib from "@gtkx/gi/glib";
import { t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, test } from "vitest";
import { runFixture } from "./helpers/fixture-process.js";

type Message = { level: number; domain: string; message: string };

const directory = mkdtempSync(join(tmpdir(), "gtkx-log-writer-"));
const library = join(directory, "libgtkx-log-writer.so");

const recordMessages = (messages: Message[]): void => {
    GLib.logSetWriterFunc((logLevel, fields) => {
        messages.push({
            level: logLevel,
            domain: decoder.decode(fields.GLIB_DOMAIN ?? new Uint8Array()),
            message: decoder.decode(fields.MESSAGE ?? new Uint8Array()),
        });

        return GLib.LogWriterOutput.HANDLED;
    });
};

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/log-writer.c"),
    "-o",
    library,
    ...execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], { encoding: "utf8" })
        .trim()
        .split(/\s+/),
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));
afterEach(() => GLib.logSetWriterDefault());

const logCritical = t.bind(library, "gtkx_log_critical", [t.string()], t.void);
const logWarning = t.bind(library, "gtkx_log_warning", [t.string()], t.void);
const refuseNull = t.bind(library, "gtkx_log_refuse_null", [t.string()], t.boolean);
const decoder = new TextDecoder();

test("a writer receives criticals and warnings, structured or not, with their domain and message", () => {
    const messages: Message[] = [];
    recordMessages(messages);
    logCritical("a structured critical");
    logWarning("a structured warning");
    refuseNull(null);

    expect(messages).toEqual([
        { level: GLib.LogLevelFlags.LEVEL_CRITICAL, domain: "GtkxLogWriter", message: "a structured critical" },
        { level: GLib.LogLevelFlags.LEVEL_WARNING, domain: "GtkxLogWriter", message: "a structured warning" },
        {
            level: GLib.LogLevelFlags.LEVEL_CRITICAL,
            domain: "GtkxLogWriter",
            message: "gtkx_log_refuse_null: assertion 'value != NULL' failed",
        },
    ]);
});

test("a writer receives every field as bytes, and a field of no bytes as null", () => {
    const received: Record<string, Uint8Array | null>[] = [];

    GLib.logSetWriterFunc((_logLevel, fields) => {
        received.push(fields);

        return GLib.LogWriterOutput.HANDLED;
    });

    GLib.logVariant(
        "GtkxLogWriter",
        GLib.LogLevelFlags.LEVEL_MESSAGE,
        new GLib.Variant("a{sv}", {
            MESSAGE: new GLib.Variant("s", "fields"),
            BYTES: new GLib.Variant("ay", new Uint8Array([1, 0, 2])),
            EMPTY: new GLib.Variant("ay", new Uint8Array()),
            EMPTY_STRING: new GLib.Variant("s", ""),
        }),
    );

    expect(received).toEqual([
        {
            MESSAGE: new TextEncoder().encode("fields"),
            PRIORITY: new TextEncoder().encode("5"),
            GLIB_DOMAIN: new TextEncoder().encode("GtkxLogWriter"),
            BYTES: new Uint8Array([1, 0, 2]),
            EMPTY: null,
            EMPTY_STRING: new Uint8Array(),
        },
    ]);
});

test("a later writer replaces the earlier one", () => {
    const first: Message[] = [];
    const second: Message[] = [];
    recordMessages(first);
    logWarning("to the first writer");
    recordMessages(second);
    logWarning("to the second writer");

    expect([first.map(({ message }) => message), second.map(({ message }) => message)]).toEqual([
        ["to the first writer"],
        ["to the second writer"],
    ]);
});

test("a message the writer logs does not reach the writer again", () => {
    const messages: string[] = [];

    GLib.logSetWriterFunc((_logLevel, fields) => {
        messages.push(decoder.decode(fields.MESSAGE ?? new Uint8Array()));
        logWarning("logged by the writer");

        return GLib.LogWriterOutput.HANDLED;
    });

    logWarning("logged by the test");
    expect(messages).toEqual(["logged by the test"]);
});

test("GLib's default writer prints what the writer passes on, throws on or cannot be called for, and all once it is removed", async () => {
    const run = await runFixture("log-writer.ts", [library]);
    expect({ code: run.code, signal: run.signal }).toEqual({ code: 0, signal: null });

    expect(JSON.parse(run.stdout)).toEqual([
        "passed on by the writer",
        "kept by the writer",
        "the call threw",
        "after the failure",
    ]);

    for (const message of [
        "passed on by the writer",
        "logged on another thread",
        "logged while a call reads a typed array",
        "thrown on by the writer",
        "logged once the writer is removed",
        "logged once the application has quit",
    ]) {
        expect(run.stderr).toContain(message);
    }

    expect(run.stderr).not.toContain("kept by the writer");
    expect(run.stderr).not.toContain("after the failure");
});
