import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const LENGTH = 2 ** 27 + 1;
const LAST = 7;

const directory = mkdtempSync(join(tmpdir(), "gtkx-byte-array-lengths-"));
const path = join(directory, "large.bin");
const descriptor = openSync(path, "w");
writeSync(descriptor, new Uint8Array([LAST]), 0, 1, LENGTH - 1);
closeSync(descriptor);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const expectWholeFile = (contents: Uint8Array): void => {
    expect(contents).toBeInstanceOf(Uint8Array);
    expect(contents.length).toBe(LENGTH);
    expect(contents[0]).toBe(0);
    expect(contents[LENGTH - 1]).toBe(LAST);
};

test("a file over 128 MiB loads into one Uint8Array", () => {
    const [, contents] = Gio.File.newForPath(path).loadContents(null);

    expectWholeFile(contents);
});

test("a file over 128 MiB loads asynchronously into one Uint8Array", async () => {
    const [contents] = await Gio.File.newForPath(path).loadContentsAsync(null);

    expectWholeFile(contents);
});

test("a caller-allocated buffer over 128 MiB reads a whole file", () => {
    const stream = Gio.File.newForPath(path).read(null);
    const [, contents, read] = stream.readAll(LENGTH, null);
    stream.close(null);

    expect(read).toBe(LENGTH);
    expectWholeFile(contents);
});

test("a string over 128 MiB returns whole", () => {
    const text = GLib.strnfill(LENGTH, "x".charCodeAt(0));

    expect(text.length).toBe(LENGTH);
    expect(text.at(-1)).toBe("x");
});

test("a GByteArray argument longer than a guint can count throws", () => {
    expect(() => GLib.ByteArray.freeToBytes(new Uint8Array(2 ** 32 + 1))).toThrow();
});
