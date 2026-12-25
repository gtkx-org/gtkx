import * as GLib from "@gtkx/gi/glib";

import * as GObject from "@gtkx/gi/gobject";

import { disconnectSignal } from "@gtkx/runtime";
import { connectSignal, getHandle, getVfuncRegistry, registerWrapperClass, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-string-lengths-"));
const library = join(directory, "libgtkx-string-lengths.so");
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
    join(import.meta.dirname, "fixtures/string-lengths.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

class TextEmitter extends GObject.Object {}

registerWrapperClass(
    TextEmitter,
    t.bind(library, "gtkx_text_emitter_get_type", [], t.biguint64)() as bigint,
    getVfuncRegistry(GObject.Object),
);

const emit = t.bind(
    library,
    "gtkx_text_emitter_emit",
    [t.object(), t.string("borrowed"), t.string("borrowed"), t.uint32, t.int32],
    t.void,
);

/** The texts a handler receives when C emits the first `size` bytes of `text` with `length`, counted in `unit`. */
const received = (text: string, size: number, length: number, unit: "bytes" | "characters" = "bytes"): string[] => {
    const emitter = new TextEmitter();
    const texts: string[] = [];
    const handlerId = connectSignal(emitter, unit, {
        callback: t.callback(
            [t.object(), { ...t.string("borrowed"), lengths: [{ index: 2, unit }] }, t.int32, t.void],
            t.void,
            { scope: "notified", hasUserData: true, userDataIndex: 3, hasDestroy: true, destroyKind: "closureNotify" },
        ),
        handler: (passed: unknown) => {
            texts.push(String(passed));
        },
        isAfter: false,
    });
    emit(getHandle(emitter), unit, text, size, length);
    disconnectSignal(emitter, handlerId);

    return texts;
};

const appended = (value: string, length: number): string | null => GLib.String.new("").appendLen(value, length).str;

test("a length longer than the string it measures throws before the call", () => {
    expect(() => GLib.String.new("").appendLen("a", 63)).toThrow(RangeError);
    expect(() => GLib.markupEscapeText("<b>", 4)).toThrow(RangeError);
    expect(() => GLib.computeChecksumForString(GLib.ChecksumType.SHA256, "abc", 4)).toThrow(RangeError);
});

test("a length within the string, or a value the function reads as the whole string, works as before", () => {
    expect(appended("abc", 2)).toBe("ab");
    expect(appended("abc", 3)).toBe("abc");
    expect(appended("abc", 0)).toBe("");
    expect(appended("abc", -1)).toBe("abc");
    expect(appended("abc", -5)).toBe("abc");
    expect(GLib.markupEscapeText("<b>", 1)).toBe("&lt;");
});

test("a length is measured in the bytes of the string's UTF-8 encoding", () => {
    expect(appended("é", 2)).toBe("é");
    expect(appended("aé", 1)).toBe("a");
    expect(() => appended("é", 3)).toThrow(RangeError);
});

test("only -1 reads as the whole string where the function documents -1 alone", () => {
    expect(Object.fromEntries(GLib.uriParseParams("a=1&b=2", -1, "&", GLib.UriParamsFlags.NONE))).toEqual({
        a: "1",
        b: "2",
    });
    expect(Object.fromEntries(GLib.uriParseParams("a=1&b=2", 3, "&", GLib.UriParamsFlags.NONE))).toEqual({ a: "1" });
    expect(() => GLib.uriParseParams("a=1", -2, "&", GLib.UriParamsFlags.NONE)).toThrow(RangeError);
});

test("a length C declares unsigned takes -1 for the whole string", () => {
    const text = "[Palette]\nName=Größe\nColor=#ffffff";
    const readColor = (length: number): string => {
        const file = new GLib.KeyFile();
        file.loadFromData(text, length, GLib.KeyFileFlags.NONE);

        return file.getString("Palette", "Color");
    };

    expect(readColor(-1)).toBe("#ffffff");
    expect(readColor(Buffer.byteLength(text))).toBe("#ffffff");
    expect(readColor(Buffer.byteLength(text) - 1)).toBe("#fffff");
    expect(() => readColor(-2)).toThrow(RangeError);
    expect(() => readColor(Buffer.byteLength(text) + 1)).toThrow(RangeError);
});

test("a count of characters is measured in the string's characters", () => {
    expect(GLib.utf8Substring("héllo", 1, 3)).toBe("él");
    expect(GLib.utf8Substring("héllo", 0, -1)).toBe("héllo");
    expect(GLib.utf8Substring("hé", 2, 2)).toBe("");
    expect(() => GLib.utf8Substring("hé", 0, 3)).toThrow(RangeError);
    expect(() => GLib.utf8Substring("hé", -1, 1)).toThrow(RangeError);
    expect(() => GLib.utf8OffsetToPointer("hé", 3)).toThrow(RangeError);
});

test("a signal handler receives a string C passes with a length as far as the length reaches", () => {
    expect(received("abcdef", 7, 3)).toEqual(["abc"]);
    expect(received("abcdef", 7, 6)).toEqual(["abcdef"]);
    expect(received("abc", 4, -1)).toEqual(["abc"]);
    expect(received("héllo", 7, 2, "characters")).toEqual(["hé"]);
});

test("a signal handler reads no further than the length of a string C passes unterminated", () => {
    expect(received("abcd", 4, 2)).toEqual(["ab"]);
    expect(received("abcd", 4, 4)).toEqual(["abcd"]);
    expect(received("hé", 3, 2, "characters")).toEqual(["hé"]);
});
