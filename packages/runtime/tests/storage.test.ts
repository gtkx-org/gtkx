import {
    alloc,
    getHandle,
    read,
    readPointerField,
    setHandle,
    t,
    write,
    writePointerField,
} from "@gtkx/runtime/internal";
import { expect, test } from "vitest";

test("fixed and strided fields share the same bounded native storage", () => {
    const storage = alloc(12);
    const field = t.field(t.int32, 4);
    const strided = t.fieldAt(t.int32);

    field.write(storage, 42);
    expect(strided.read(storage, 4)).toBe(42);
    strided.write(storage, 8, -7);
    expect(read(storage, t.int32, 8)).toBe(-7);
    write(storage, t.int32, 4, 19);
    expect(field.read(storage)).toBe(19);
    expect(() => strided.write(storage, 9, 99)).toThrow();
    expect(strided.read(storage, 8)).toBe(-7);
});

test("an allocation larger than the address space throws", () => {
    expect(() => alloc(2 ** 53)).toThrow();
});

test("repeated field reads and writes leave no native memory behind", () => {
    const storage = alloc(4);
    const accessAll = (count: number): void => {
        for (let i = 0; i < count; i++) {
            write(storage, t.float32, 0, i);
            read(storage, t.float32, 0);
        }
    };
    accessAll(1000);
    const before = process.memoryUsage().rss;

    accessAll(100_000);

    expect(process.memoryUsage().rss - before).toBeLessThan(32 * 1024 * 1024);
});

test("string fields preserve Unicode, replacement, null and failed writes", () => {
    const storage = alloc(8);
    const string = t.string();

    expect(readPointerField(storage, string, 0)).toBeNull();
    writePointerField(storage, string, 0, "\u{FEFF}café");
    expect(readPointerField(storage, string, 0)).toBe("\u{FEFF}café");
    expect(() => writePointerField(storage, string, 0, "a\0b")).toThrow();
    expect(readPointerField(storage, string, 0)).toBe("\u{FEFF}café");
    writePointerField(storage, string, 0, "");
    expect(readPointerField(storage, string, 0)).toBe("");
    writePointerField(storage, string, 0, null);
    expect(readPointerField(storage, string, 0)).toBeNull();
});

test("wrappers retain their assigned handle across field operations", () => {
    const wrapper = {};
    const storage = alloc(4);
    setHandle(wrapper, storage);
    write(getHandle(wrapper), t.int32, 0, 17);

    expect(getHandle(wrapper)).toBe(storage);
    expect(read(storage, t.int32, 0)).toBe(17);
    expect(() => getHandle({})).toThrow(TypeError);
    expect(() => getHandle(() => storage)).toThrow(TypeError);
});

test("function output conversion shares the compiled reference storage contract", () => {
    const parse = t.fn("libc.so.6", "strtol", {
        args: [{ type: t.string() }, { type: t.string(), direction: "out" }, { type: t.int32 }],
        returns: t.int64,
    });

    expect(parse("123tail", 10)).toEqual([123, "tail"]);
    expect(parse("42rest", 10)).toEqual([42, "rest"]);
});

test("byte-array output preserves its Uint8Array representation", () => {
    const duplicate = t.bind(
        "libglib-2.0.so.0",
        "g_memdup2",
        [t.fixedArray(t.uint8, 3), t.biguint64],
        t.fixedArray(t.uint8, 3, "full", { isBytes: true }),
    );

    const copied = duplicate(new Uint8Array([1, 0, 255]), 3n);
    expect(copied).toBeInstanceOf(Uint8Array);
    expect(copied).toEqual(new Uint8Array([1, 0, 255]));
});
