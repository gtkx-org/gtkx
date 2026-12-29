import * as GLib from "@gtkx/gi/glib";
import { t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { expectReleased } from "./helpers/memory.js";

type Handler = (text: string) => number;

const directory = mkdtempSync(join(tmpdir(), "gtkx-failed-calls-"));
const library = join(directory, "libgtkx-failed-calls.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const FALLBACK = -7;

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
