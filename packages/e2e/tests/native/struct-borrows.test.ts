import * as GObject from "@gtkx/gi/gobject";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import {
    alloc,
    type ExternalObject,
    getHandle,
    type Handle,
    isNativeHandleAlive,
    readPointerField,
    releaseHandle,
    t,
    wrapHandle,
} from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { runCodegen } from "../../../codegen/src/index.js";
import { didSettle, drainGC } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-struct-borrows-"));
const library = join(directory, "libgtkx-struct-borrows.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/struct-borrows.c"),
    "-o",
    library,
    ...compileFlags,
]);
writeFileSync(
    join(directory, "GtkxBorrow-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <namespace name="GtkxBorrow" version="1.0" shared-library="${library}" c:identifier-prefixes="GtkxBorrow"
         c:symbol-prefixes="gtkx_borrow">
         <record name="Entry" c:type="GtkxBorrowEntry">
           <field name="name" writable="1"><type name="utf8" c:type="gchar*"/></field>
           <field name="value" writable="1"><type name="gint" c:type="gint"/></field>
         </record>
         <record name="Holder" c:type="GtkxBorrowHolder">
           <field name="entry" writable="1"><type name="Entry" c:type="GtkxBorrowEntry*"/></field>
           <method name="free" c:identifier="gtkx_borrow_holder_free">
             <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
             <parameters>
               <instance-parameter name="holder" transfer-ownership="none">
                 <type name="Holder" c:type="GtkxBorrowHolder*"/>
               </instance-parameter>
             </parameters>
           </method>
           <function name="fill" c:identifier="gtkx_borrow_holder_fill">
             <return-value transfer-ownership="none"><type name="none" c:type="void"/></return-value>
             <parameters>
               <parameter name="name" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
               <parameter name="value" transfer-ownership="none"><type name="gint" c:type="gint"/></parameter>
               <parameter name="holder" direction="out" caller-allocates="1" transfer-ownership="none">
                 <type name="Holder" c:type="GtkxBorrowHolder*"/>
               </parameter>
             </parameters>
           </function>
         </record>
       </namespace>
     </repository>`,
);
const linkDir = join(directory, "link");
await runCodegen({
    libraries: ["GtkxBorrow-1.0"],
    girPath: [directory],
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});
const GtkxBorrow = (await import(join(linkDir, "gtkxborrow", "index.js"))) as {
    Holder: { fill: (name: string, value: number) => { entry: { name: string | null; value: number } | null } };
};
afterAll(() => rmSync(directory, { recursive: true, force: true }));

type NativeValue = ExternalObject<Handle>;

const ITER_SIZE = 16;
const list = (ownership: "borrowed" | "full") =>
    t.boxed("GtkxBorrowList", {
        ownership,
        sharedLibrary: library,
        getTypeFnName: "gtkx_borrow_list_get_type",
        isRefCounted: true,
    });
const iter = (options: { ownership?: "borrowed" | "full"; isCallerAllocated?: boolean } = {}) =>
    t.boxed("GtkxBorrowIter", {
        ...options,
        sharedLibrary: library,
        getTypeFnName: "gtkx_borrow_iter_get_type",
        size: ITER_SIZE,
    });
const cursor = t.boxed("GtkxBorrowCursor", {
    sharedLibrary: library,
    getTypeFnName: "gtkx_borrow_cursor_get_type",
    size: ITER_SIZE,
    isCallerAllocated: true,
});
const entry = t.struct("borrowed", { size: 16 });

const newList = t.bind(library, "gtkx_borrow_list_new", [t.int32], list("full")) as (length: number) => NativeValue;
const getStart = t.bind(
    library,
    "gtkx_borrow_list_get_start",
    [list("borrowed"), iter({ isCallerAllocated: true })],
    t.void,
);
const initIter = t.bind(
    library,
    "gtkx_borrow_iter_init",
    [iter({ isCallerAllocated: true }), list("borrowed")],
    t.void,
);
const iterate = t.bind(library, "gtkx_borrow_list_iterate", [list("borrowed")], iter({ ownership: "full" })) as (
    list: NativeValue,
) => NativeValue;
const copyIter = t.bind(library, "gtkx_borrow_iter_copy", [iter()], iter({ ownership: "full" })) as (
    iter: NativeValue,
) => NativeValue;
const next = t.bind(library, "gtkx_borrow_iter_next", [iter()], t.int32);
const listsFreed = t.bind(library, "gtkx_borrow_lists_freed", [], t.int32) as () => number;
const getCursor = t.bind(library, "gtkx_borrow_object_get_cursor", [t.object(), cursor], t.void);
const getCursorConsulting = t.bind(
    library,
    "gtkx_borrow_object_get_cursor_consulting",
    [t.object(), t.object(), cursor],
    t.void,
);
const cursorTypeName = t.bind(library, "gtkx_borrow_cursor_type_name", [cursor], t.string());
const newHolder = t.bind(
    library,
    "gtkx_borrow_holder_new",
    [t.string(), t.int32],
    t.struct("full", { size: 8, sharedLibrary: library, freeFnName: "gtkx_borrow_holder_free" }),
) as (name: string, value: number) => NativeValue;
const getName = t.bind(
    library,
    "gtkx_borrow_entry_get_name",
    [entry],
    t.struct("full", { size: 8, sharedLibrary: library, freeFnName: "gtkx_borrow_name_free" }),
) as (entry: NativeValue) => NativeValue;
const holdersFreed = t.bind(library, "gtkx_borrow_holders_freed", [], t.int32) as () => number;
const iterType = t.bind(library, "gtkx_borrow_iter_get_type", [], t.biguint64)() as bigint;
const cursorType = t.bind(library, "gtkx_borrow_cursor_get_type", [], t.biguint64)() as bigint;

const VIEW_SIZE = 16;
const filled = (size: number) =>
    ({
        type: t.struct("borrowed", { size, isCallerAllocated: true }),
        direction: "out",
        isCallerAllocated: true,
    }) as const;
const view = t.struct("borrowed", { size: VIEW_SIZE });
class View {}
class ViewIter {}
const mapView = t.fn(library, "gtkx_borrow_view_map", {
    args: [{ type: list("borrowed") }, filled(VIEW_SIZE)],
    returns: t.void,
}) as (list: NativeValue, filled: View) => View;
const tryMapView = t.fn(library, "gtkx_borrow_view_try_map", {
    args: [{ type: list("borrowed") }, { type: t.boolean }, { ...filled(VIEW_SIZE), isReleasedOnFailure: true }],
    returns: t.boolean,
}) as (list: NativeValue, fail: boolean, filled: View) => [boolean, View];
const unmapView = t.fn(library, "gtkx_borrow_view_unmap", {
    args: [{ type: view, isReleased: true }],
    returns: t.void,
}) as (mapped: NativeValue) => void;
const viewGet = t.fn(library, "gtkx_borrow_view_get", {
    args: [{ type: view }, { type: t.int32 }],
    returns: t.int32,
}) as (mapped: NativeValue, index: number) => number;
const viewGetStart = t.fn(library, "gtkx_borrow_view_get_start", {
    args: [{ type: view }, filled(ITER_SIZE)],
    returns: t.void,
}) as (mapped: NativeValue, filled: ViewIter) => ViewIter;
const viewIterGet = t.fn(library, "gtkx_borrow_view_iter_get", {
    args: [{ type: t.struct("borrowed", { size: ITER_SIZE }) }],
    returns: t.int32,
}) as (iter: NativeValue) => number;
class PeekedNumber {}
const viewPeek = t.fn(library, "gtkx_borrow_view_peek", {
    args: [{ type: view }, { type: t.int32 }],
    returns: t.struct("borrowed", { size: 4, wrapperClass: PeekedNumber }),
}) as (mapped: NativeValue, index: number) => PeekedNumber;
const numberGet = t.fn(library, "gtkx_borrow_number_get", {
    args: [{ type: t.struct("borrowed", { size: 4 }) }],
    returns: t.int32,
}) as (peeked: NativeValue) => number;
const newView = (): View => mapView(newList(3), wrapHandle(alloc(VIEW_SIZE, undefined, true), View));

const walk = (walked: NativeValue): unknown[] => [next(walked), next(walked), next(walked), next(walked)];
const readName = (read: NativeValue): unknown => readPointerField(read, t.string(), 0);
const readCursor = (read: NativeValue): unknown[] => [cursorTypeName(read)];
const failure = (operation: () => unknown): Error => {
    try {
        operation();
    } catch (error) {
        if (error instanceof Error) {
            return error;
        }
    }
    throw new Error("The operation did not fail with an error");
};
const readEntry = (read: NativeValue): unknown[] => [
    readPointerField(read, t.string(), 0),
    readPointerField(read, t.int32, 8),
];

const fills: [string, () => NativeValue][] = [
    [
        "fills from the instance it is called on",
        () => {
            const filled = alloc(ITER_SIZE, iterType);
            getStart(newList(3), filled);
            return filled;
        },
    ],
    [
        "fills from an argument",
        () => {
            const filled = alloc(ITER_SIZE, iterType);
            initIter(filled, newList(3));
            return filled;
        },
    ],
    ["returns", () => iterate(newList(3))],
    ["copies from an iterator", () => copyIter(iterate(newList(3)))],
];

test.each(fills)("an iterator a call %s keeps its list alive until both are dropped", async (_, create) => {
    const freed = listsFreed();
    const retained = new Set([create()]);
    await drainGC(6);

    expect(listsFreed()).toBe(freed);
    expect(Array.from(retained, walk)).toEqual([[10, 20, 30, -1]]);

    retained.clear();
    expect(await didSettle(() => listsFreed() === freed + 1)).toBe(true);
});

test("a struct pointing at an object keeps the object alive until both are dropped", async () => {
    const { object, retained } = (() => {
        const target = new GObject.Object();
        const filled = alloc(ITER_SIZE, cursorType);
        getCursor(getHandle(target), filled);
        return { object: getHandle(target), retained: new Set([filled]) };
    })();
    await drainGC(6);

    expect(isNativeHandleAlive(object)).toBe(true);
    expect(Array.from(retained, readCursor)).toEqual([["GObject"]]);

    retained.clear();
    expect(await didSettle(() => !isNativeHandleAlive(object))).toBe(true);
});

test("a struct a call fills keeps its instance alive but not an object the call only consults", async () => {
    const { object, consulted, retained } = (() => {
        const target = new GObject.Object();
        const other = new GObject.Object();
        const filled = alloc(ITER_SIZE, cursorType);
        getCursorConsulting(getHandle(target), getHandle(other), filled);
        return { object: getHandle(target), consulted: getHandle(other), retained: new Set([filled]) };
    })();

    expect(await didSettle(() => !isNativeHandleAlive(consulted))).toBe(true);
    expect(isNativeHandleAlive(object)).toBe(true);
    expect(Array.from(retained, readCursor)).toEqual([["GObject"]]);

    retained.clear();
    expect(await didSettle(() => !isNativeHandleAlive(object))).toBe(true);
});

test("a struct read from a field keeps the record holding it alive until both are dropped", async () => {
    const freed = holdersFreed();
    const retained = new Set([readPointerField(newHolder("first", 7), entry, 0) as NativeValue]);
    await drainGC(6);

    expect(holdersFreed()).toBe(freed);
    expect(Array.from(retained, readEntry)).toEqual([["first", 7]]);

    retained.clear();
    expect(await didSettle(() => holdersFreed() === freed + 1)).toBe(true);
});

test("a struct a call fills in storage the caller allocated is released through its free method", async () => {
    const freed = holdersFreed();
    const retained = new Set([GtkxBorrow.Holder.fill("third", 5)]);
    await drainGC(6);

    expect(holdersFreed()).toBe(freed);
    expect(Array.from(retained, ({ entry: filled }) => [filled?.name, filled?.value])).toEqual([["third", 5]]);

    retained.clear();
    expect(await didSettle(() => holdersFreed() === freed + 1)).toBe(true);
});

test("a struct a call returns from a struct read through a field keeps the record holding both alive", async () => {
    const freed = holdersFreed();
    const retained = new Set([getName(readPointerField(newHolder("second", 3), entry, 0) as NativeValue)]);
    await drainGC(6);

    expect(holdersFreed()).toBe(freed);
    expect(Array.from(retained, readName)).toEqual(["second"]);

    retained.clear();
    expect(await didSettle(() => holdersFreed() === freed + 1)).toBe(true);
});

test("a record a call releases refuses every later use, as does every record a call filled from it", () => {
    const mapped = newView();
    const iter = viewGetStart(getHandle(mapped), wrapHandle(alloc(ITER_SIZE, undefined, true), ViewIter));

    expect([viewGet(getHandle(mapped), 1), viewIterGet(getHandle(iter))]).toEqual([20, 10]);

    unmapView(getHandle(mapped));

    expect(() => viewGet(getHandle(mapped), 1)).toThrow();
    expect(() => viewIterGet(getHandle(iter))).toThrow();
    expect(() => unmapView(getHandle(mapped))).toThrow();
});

test("a record a call returns without a copy from a released record refuses every later use", () => {
    const mapped = newView();
    const peeked = viewPeek(getHandle(mapped), 2);

    expect(numberGet(getHandle(peeked))).toBe(30);

    unmapView(getHandle(mapped));

    expect(() => numberGet(getHandle(peeked))).toThrow();
});

test("a record that ends with the record it points into reports that it was released, as that record does", () => {
    const mapped = newView();
    const peeked = viewPeek(getHandle(mapped), 2);
    const released = viewPeek(getHandle(mapped), 1);

    releaseHandle(getHandle(released));
    unmapView(getHandle(mapped));

    expect(() => numberGet(getHandle(peeked))).toThrow(failure(() => numberGet(getHandle(released))));
});

test("a record a call fills only on success ends when the call fails", () => {
    const [mapped, view] = tryMapView(newList(3), false, wrapHandle(alloc(VIEW_SIZE, undefined, true), View));
    const [failed, unfilled] = tryMapView(newList(3), true, wrapHandle(alloc(VIEW_SIZE, undefined, true), View));

    expect([mapped, viewGet(getHandle(view), 2), failed]).toEqual([true, 30, false]);
    expect(() => viewGet(getHandle(unfilled), 2)).toThrow();

    unmapView(getHandle(view));
});
