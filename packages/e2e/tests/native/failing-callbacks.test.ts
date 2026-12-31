import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { getHandle, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { createTypeNameFactory } from "../helpers/unique-name.js";
import { didSettle } from "./helpers/memory.js";

const uniqueName = createTypeNameFactory("Failing");
const directory = mkdtempSync(join(tmpdir(), "gtkx-failing-callbacks-"));
const library = join(directory, "libgtkx-failing-callbacks.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const POINTER_SIZE = 8;

const fail = (): never => {
    throw new CallbackError();
};

class CallbackError extends Error {}

class Menu extends Gio.MenuModel {
    protected override vfuncGetItemLinks(): Map<string, Gio.MenuModel> {
        return new Map([["section", new Gio.Menu()]]);
    }
}

class FailingMenu extends Gio.MenuModel {
    protected override vfuncGetItemLinks(): Map<string, Gio.MenuModel> {
        throw new CallbackError();
    }
}

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/failing-callbacks.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const menuModel = t.object("borrowed", undefined, "GMenuModel");

const fillArguments = [
    t.ref(t.string("full")),
    t.ref(t.object("full")),
    t.ref(t.hashTable(t.string("full"), t.string("full"), "full")),
    t.ref(t.sizedArray(t.int32, 4, "full")),
    t.ref(t.int32),
    t.ref(t.float64),
    t.struct("borrowed", { size: 2 * POINTER_SIZE, isCallerAllocated: true }),
    t.buffer,
];

const fillCallback = t.callback(fillArguments, t.boolean, {
    scope: "notified",
    hasUserData: true,
    userDataArgIndex: 1,
    userDataIndex: 7,
});

const loadCallback = t.callback([t.ref(t.string("full")), t.buffer], t.object("full", undefined, "GMenuModel"), {
    hasUserData: true,
    userDataIndex: 1,
    canThrow: true,
});

const replaceCallback = t.callback(
    [
        t.ref(t.sizedArray(t.int32, 1, "full"), true),
        t.ref(t.int32, true),
        t.ref(t.object("full", undefined, "GMenuModel")),
    ],
    t.void,
);

const notifyCallback = t.callback([], t.void);
const countCallback = t.callback([], t.int32);
const reported = t.bind(library, "gtkx_failing_reported", [], t.int32);
const fill = t.bind(library, "gtkx_failing_fill", [fillCallback], t.void);
const startFill = t.bind(library, "gtkx_failing_fill_start", [fillCallback], t.buffer);
const isFillDone = t.bind(library, "gtkx_failing_fill_is_done", [t.buffer], t.boolean);
const finishFill = t.bind(library, "gtkx_failing_fill_finish", [t.buffer], t.boolean);
const replaceNumbers = t.fn(library, "gtkx_failing_replace", { args: [{ type: replaceCallback }], returns: t.void });
const load = t.fn(library, "gtkx_failing_load", { args: [{ type: loadCallback }], returns: t.void });
const count = t.bind(library, "gtkx_failing_count", [countCallback, countCallback], t.void);
const runLoop = t.bind(library, "gtkx_failing_run_loop", [notifyCallback, countCallback], t.void);
const countLinks = t.bind(library, "gtkx_failing_links", [menuModel, menuModel], t.void);
const WorkingModel = registerClass(Menu, { typeName: uniqueName("GtkxMenu") });
const FailingModel = registerClass(FailingMenu, { typeName: uniqueName("GtkxFailingMenu") });

test("a callback that throws leaves its C caller empty outputs and a zero result", () => {
    expect(() => fill(fail)).toThrow(CallbackError);
    expect(reported()).toBe(1);
});

test("a callback that throws on behalf of another thread leaves that thread empty outputs", async () => {
    const run = startFill(fail);
    const report = Promise.withResolvers<unknown>();
    process.setUncaughtExceptionCaptureCallback(report.resolve);
    await expect(report.promise).resolves.toBeInstanceOf(CallbackError);
    process.setUncaughtExceptionCaptureCallback(null);
    await expect(didSettle(() => isFillDone(run) === true)).resolves.toBe(true);
    expect(finishFill(run)).toBe(true);
});

test("a vfunc that throws leaves its C caller empty outputs, and a vfunc called after it still runs", () => {
    expect(() => countLinks(getHandle(new FailingModel()), getHandle(new WorkingModel()))).toThrow(CallbackError);
    expect(reported()).toBe(10);
});

test("a callback that throws is not called again before its call throws, and other callbacks are", () => {
    const calls: string[] = [];

    const first = (): number => {
        calls.push("first");

        return fail();
    };

    const second = (): number => {
        calls.push("second");

        return 2;
    };

    expect(() => count(first, second)).toThrow(CallbackError);
    expect(calls).toEqual(["first", "second", "second"]);
    expect(reported()).toBe(4);
});

test("a callback whose later output is refused leaves the count of the array it replaced", () => {
    expect(() => replaceNumbers(() => [[7], new GObject.Object()])).toThrow(TypeError);
    expect(reported()).toBe(7);
});

test("a callback that can fail reports an error to its C caller when its result is refused", () => {
    expect(() => load(() => [new GObject.Object(), "text"])).toThrow(TypeError);
    expect(reported()).toBe(1);
});

test("callbacks a nested main loop calls run after a callback of the same call threw", () => {
    let calls = 0;
    expect(() => runLoop(fail, () => ++calls)).toThrow(CallbackError);
    expect(calls).toBe(3);
});
