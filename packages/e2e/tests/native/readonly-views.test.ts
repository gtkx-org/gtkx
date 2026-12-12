import {
    type Descriptor,
    alloc,
    fromNative,
    getHandle,
    readCountedArray,
    readPointerField,
    t,
    wrapHandle,
    write,
    writePointerField,
} from "@gtkx/runtime/internal";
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
const TABLE_SIZE = 48;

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
const constPart = t.struct("borrowed", { size: PART_SIZE, wrapperClass: ViewPart, isConst: true });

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

    get counts(): number[] {
        const { length, data } = readCountedArray(getHandle(this), 32, 40, 4);
        return Array.from({ length }, (_, index) => readPointerField(data, t.int32, index * 4) as number);
    }

    set counts(values: number[]) {
        const { data } = readCountedArray(getHandle(this), 32, 40, 4);
        for (const [index, value] of values.entries()) {
            writePointerField(data, t.int32, index * 4, value);
        }
    }
}

const getTable = t.fn(library, "gtkx_view_table_get", {
    args: [],
    returns: t.struct("borrowed", { size: TABLE_SIZE, wrapperClass: ViewTable, isConst: true }),
}) as () => ViewTable;
const kind = t.bind(library, "gtkx_view_kind", [], t.int32) as () => number;
const partValue = t.bind(library, "gtkx_view_part_value", [], t.int32) as () => number;
const linkedValue = t.bind(library, "gtkx_view_linked_value", [], t.int32) as () => number;
const count = t.bind(library, "gtkx_view_count", [t.int32], t.int32) as (index: number) => number;
const filledCount = t.bind(library, "gtkx_view_filled_count", [t.int32], t.int32) as (index: number) => number;
const released = t.bind(library, "gtkx_view_released", [], t.int32) as () => number;
const bindPart = <Result>(name: string, type: Descriptor, returns: Descriptor, isReleased = false) => {
    const call = t.fn(library, name, { args: [{ type, isReleased }], returns });
    return (record: ViewPart): Result => call(getHandle(record)) as Result;
};
const bump = bindPart<void>("gtkx_view_part_bump", part, t.void);
const readPart = bindPart<number>("gtkx_view_part_read", constPart, t.int32);
const release = bindPart<void>("gtkx_view_part_release", part, t.void, true);
const bumpPartsCall = t.fn(library, "gtkx_view_parts_bump", { args: [{ type: t.array(part) }], returns: t.void });
const bumpParts = (records: ViewPart[]): void => {
    bumpPartsCall(records.map(getHandle));
};
const fillTableCall = t.fn(library, "gtkx_view_table_fill", {
    args: [{ type: t.struct("borrowed", { size: TABLE_SIZE, wrapperClass: ViewTable }) }],
    returns: t.void,
});
const fillTable = (table: ViewTable): void => {
    fillTableCall(getHandle(table));
};

test("a record a library returns behind a pointer to const refuses every field write", () => {
    const table = getTable();

    expect(table).toBeInstanceOf(ViewTable);
    expect(table.kind).toBe(1);
    expect(() => {
        table.kind = 5;
    }).toThrow();
    expect(() => {
        write(getHandle(table), t.int32, 0, 5);
    }).toThrow();
    expect(kind()).toBe(1);
});

test("a record embedded in a read-only view refuses every field write", () => {
    const embedded = getTable().part;

    expect(embedded.value).toBe(2);
    expect(() => {
        embedded.value = 5;
    }).toThrow();
    expect(partValue()).toBe(2);
});

test("a record a read-only view points to refuses every field write", () => {
    const linked = getTable().link;

    expect(linked.value).toBe(3);
    expect(() => {
        linked.value = 4;
    }).toThrow();
    expect(linkedValue()).toBe(3);
});

test("an array a read-only view points to refuses element writes", () => {
    const table = getTable();

    expect(table.counts).toEqual([5, 6]);
    expect(() => {
        table.counts = [7, 8];
    }).toThrow();
    expect(count(0)).toBe(5);
});

test("an array a record the app allocates points to takes element writes", () => {
    const owned = wrapHandle(alloc(TABLE_SIZE), ViewTable);
    fillTable(owned);

    owned.counts = [7, 8];

    expect(owned.counts).toEqual([7, 8]);
    expect(filledCount(1)).toBe(8);
});

test("a call that takes a record without const refuses a view its library declares const", () => {
    const embedded = getTable().part;

    expect(() => {
        bump(embedded);
    }).toThrow();
    expect(partValue()).toBe(2);
    expect(readPart(embedded)).toBe(2);
});

test("a call that takes an array of records without const refuses a view its library declares const", () => {
    const embedded = getTable().part;

    expect(() => {
        bumpParts([embedded]);
    }).toThrow();
    expect(partValue()).toBe(2);
});

test("a call that takes a record without const changes a view its library lends without const", () => {
    bump(getTable().link);

    expect(linkedValue()).toBe(4);
});

test("a call that releases a record refuses a view of memory its library keeps", () => {
    expect(() => {
        release(getTable().link);
    }).toThrow();
    expect(released()).toBe(0);
    expect(linkedValue()).toBe(4);
});

test("a record the app allocates takes field writes that reach C, until a call releases it", () => {
    const owned = wrapHandle(alloc(PART_SIZE), ViewPart);

    owned.value = 7;
    expect(readPart(owned)).toBe(7);
    bump(owned);
    expect(owned.value).toBe(8);
    release(owned);

    expect(released()).toBe(1);
    expect(() => owned.value).toThrow();
});
