import { fromNative, getHandle, readPointerField, t, writePointerField } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-readonly-views-"));
const library = join(directory, "libgtkx-readonly-views.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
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
    join(import.meta.dirname, "fixtures/readonly-views.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const PART_SIZE = 16;

class ViewPart {
    get value(): number {
        return readPointerField(getHandle(this), t.int32, 0) as number;
    }

    set value(value: number) {
        writePointerField(getHandle(this), t.int32, 0, value);
    }
}

const embeddedPart = t.struct("borrowed", { size: PART_SIZE, wrapperClass: ViewPart, isInline: true });
const part = t.struct("borrowed", { size: PART_SIZE, wrapperClass: ViewPart });

class ViewTable {
    get kind(): number {
        return readPointerField(getHandle(this), t.int32, 0) as number;
    }

    set kind(value: number) {
        writePointerField(getHandle(this), t.int32, 0, value);
    }

    get part(): ViewPart {
        return fromNative(part, readPointerField(getHandle(this), embeddedPart, 8)) as ViewPart;
    }

    get link(): ViewPart {
        return fromNative(part, readPointerField(getHandle(this), part, 24)) as ViewPart;
    }
}

const getTable = t.fn(library, "gtkx_view_table_get", {
    args: [],
    returns: t.struct("borrowed", { size: 32, wrapperClass: ViewTable, isReadonly: true }),
}) as () => Readonly<ViewTable>;
const linkedValue = t.bind(library, "gtkx_view_linked_value", [], t.int32) as () => number;

const hasSetter = (view: object, name: string): boolean =>
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(view) as object, name)?.set !== undefined;

test("a record a library returns behind a pointer to const reads its fields and has no setters", () => {
    const table = getTable();

    expect(hasSetter(table, "kind")).toBe(false);
    expect(table.kind).toBe(1);
    expect(table).toBeInstanceOf(ViewTable);
    expect(() => {
        (table as ViewTable).kind = 5;
    }).toThrow(TypeError);
    expect(getTable().kind).toBe(1);
});

test("a record embedded in a read-only view is read-only too", () => {
    const embedded = getTable().part;

    expect(hasSetter(embedded, "value")).toBe(false);
    expect(embedded.value).toBe(2);
    expect(Reflect.set(embedded, "value", 5)).toBe(false);
    expect(getTable().part.value).toBe(2);
});

test("a record a read-only view points to without const stays writable", () => {
    const linked = getTable().link;

    linked.value = 4;

    expect(linkedValue()).toBe(4);
});
