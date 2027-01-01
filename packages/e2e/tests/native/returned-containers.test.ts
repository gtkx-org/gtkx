import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { alloc, getHandle, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { didSettle, expectReleased } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-returned-containers-"));
const library = join(directory, "libgtkx-returned-containers.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gio-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

let nextType = 0;

const appInfoType = () =>
    registerClass(
        class extends GObject.Object implements Gio.AppInfoImpl {
            declare getSupportedTypes: Gio.AppInfo["getSupportedTypes"];
            types: string[] = [];

            vfuncGetSupportedTypes(): string[] {
                return this.types;
            }
        },
        { typeName: `GtkxReturnedTypes${String(process.pid)}_${String(nextType++)}`, implements: [Gio.AppInfo] },
    );

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/returned-containers.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const record = t.bind(library, "gtkx_returned_record", [t.object()], t.void);
const isCurrent = t.bind(library, "gtkx_returned_is_current", [t.object()], t.boolean);
const read = t.bind(library, "gtkx_returned_read", [], t.string("full"));
const isFreed = t.bind(library, "gtkx_returned_is_freed", [], t.boolean);

const sumOwned = t.bind(
    library,
    "gtkx_returned_sum_owned",
    [t.callback([t.ref(t.int32)], t.sizedArray(t.float64, 0, "full"), { scope: "call" })],
    t.float64,
);

const countOwned = t.bind(
    library,
    "gtkx_returned_count_owned",
    [
        t.callback([], t.hashTable(t.string("full"), t.object("full", undefined, "GCancellable"), "full"), {
            scope: "call",
        }),
    ],
    t.uint32,
);

const readOutputs = t.fn(library, "gtkx_returned_read_outputs", {
    args: [
        {
            type: t.callback(
                [t.ref(t.array(t.string())), t.ref(t.hashTable(t.string("full"), t.string("full")))],
                t.void,
                { scope: "call" },
            ),
        },
    ],
    returns: t.string("full"),
}) as (produce: () => [string[], Map<string, string>]) => string;

const keepsString = t.fn(library, "gtkx_returned_keeps_string", {
    args: [{ type: t.callback([t.ref(t.string())], t.void, { scope: "call" }) }],
    returns: t.boolean,
}) as (produce: () => string) => boolean;

const countDropped = t.fn(library, "gtkx_returned_count_dropped", {
    args: [
        {
            type: t.callback(
                [
                    t.ref(
                        t.fundamental("libgobject-2.0.so.0", "g_param_spec_ref", "g_param_spec_unref", {
                            typeName: "GParam",
                        }),
                    ),
                ],
                t.void,
                { scope: "call" },
            ),
        },
    ],
    returns: t.uint32,
}) as (produce: () => GObject.ParamSpec | null) => number;

const takeRecord = t.bind(
    library,
    "gtkx_returned_take_owned",
    [t.callback([], t.struct("full"), { scope: "call" })],
    t.boolean,
);

const takeSizedRecord = t.bind(
    library,
    "gtkx_returned_take_owned",
    [t.callback([], t.struct("full", { size: 16, isValueSafe: true }), { scope: "call" })],
    t.boolean,
);

const hasBorrowedRecord = t.bind(
    library,
    "gtkx_returned_has_borrowed",
    [t.callback([], t.struct("borrowed", { size: 16 }), { scope: "call" })],
    t.boolean,
);

const lendRecord = t.bind(
    library,
    "gtkx_returned_lend",
    [t.callback([t.struct("borrowed", { size: 16 })], t.void, { scope: "call" })],
    t.void,
);

test("a vfunc's borrowed array stays where its caller reads it until the vfunc returns other values", () => {
    const Info = appInfoType();
    const info = new Info();
    info.types = ["text/plain", "text/html"];
    record(getHandle(info));
    expect(isCurrent(getHandle(info))).toBe(true);
    expect(read()).toBe("text/plain,text/html");
    info.types = ["image/png"];
    expect(info.getSupportedTypes()).toEqual(["image/png"]);
    expect(isFreed()).toBe(true);
});

test("a vfunc's borrowed array belongs to the instance it was called on until that instance is finalized", async () => {
    const Info = appInfoType();
    const other = new Info();
    other.types = ["image/png"];

    (() => {
        const info = new Info();
        info.types = ["text/plain"];
        record(getHandle(info));
    })();

    expect(other.getSupportedTypes()).toEqual(["image/png"]);
    expect(isFreed()).toBe(false);
    expect(read()).toBe("text/plain");
    expect(await didSettle(() => isFreed() === true)).toBe(true);
});

test("an owned array a callback returns that cannot be encoded makes the call throw", () => {
    expect(() => sumOwned(() => Float64Array.of(0, 0.5, 1))).toThrow();
    expect(sumOwned(() => [0, 0.5, 1])).toBe(1.5);
});

test("an owned table a callback returns that cannot be encoded makes the call throw, and both objects are released", async () => {
    await expectReleased(() => {
        const object = new GObject.Object();
        const cancellable = new Gio.Cancellable();
        expect(() => countOwned(() => new Map([["object", getHandle(object)]]))).toThrow();
        expect(countOwned(() => new Map([["cancellable", getHandle(cancellable)]]))).toBe(1);

        return [object, cancellable];
    });
});

test("a callback keeps the array and the table it writes to its arguments while its caller reads them", () => {
    const table = new Map([["one", "1"]]);
    expect(readOutputs(() => [["text/plain", "text/html"], table])).toBe("text/plain,text/html 1");
});

test("a callback writes the same copy of an equal string to its argument", () => {
    expect(keepsString(() => "text/plain")).toBe(true);
});

test("a callback gives up the value it wrote to its argument when it writes another one", async () => {
    await expectReleased(() => {
        const flags = GObject.ParamFlags.READWRITE;
        const specs = ["first", "second"].map((name) => GObject.paramSpecBoolean(name, null, null, false, flags));
        const written = specs.values();
        expect(countDropped(() => written.next().value ?? null)).toBe(1);

        return specs;
    });
});

test("an owned record a callback returns that cannot be transferred makes the call throw", () => {
    const record = alloc(16);
    expect(() => takeRecord(() => record)).toThrow();
    expect(takeSizedRecord(() => record)).toBe(true);
});

test("a record a callback returns after the call that lent it has ended makes the call throw", () => {
    let lent: unknown = null;

    lendRecord((record: unknown) => {
        lent = record;
    });

    expect(() => hasBorrowedRecord(() => lent)).toThrow();
    expect(() => takeSizedRecord(() => lent)).toThrow();
    expect(hasBorrowedRecord(() => alloc(16))).toBe(true);
});
