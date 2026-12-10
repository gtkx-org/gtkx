import * as GLib from "@gtkx/gi/glib";

import type { Ref } from "@gtkx/native";
import { t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-text-buffer-"));
const library = join(directory, "libgtkx-text-buffer.so");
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
    join(import.meta.dirname, "fixtures/text-buffer.c"),
    "-o",
    library,
    ...compileFlags,
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const relay = t.fn(library, "gtkx_text_relay", {
    args: [
        { type: t.string() },
        { type: t.string() },
        {
            type: t.callback([t.string(), t.buffer], t.string("full"), {
                scope: "call",
                hasUserData: true,
                userDataIndex: 1,
            }),
        },
    ],
    returns: t.string("full"),
}) as (outer: string, inner: string, func: (text: string) => string) => string;

const append = t.bind(library, "gtkx_text_append", [t.string(), t.ref(t.string("full"), true)], t.void);

/** Passes and receives strings longer than any a test passes around them, so an overlap would show. */
const exchangeStrings = (): string[] => [
    GLib.strdup("x".repeat(300)),
    ...GLib.strsplit("first,second,third", ",", -1),
    GLib.strjoinv("+", ["y".repeat(200), "z".repeat(200)]),
];

test("a string argument stays intact while a later argument runs code that passes and returns strings", () => {
    const exchanged: string[][] = [];
    let written: unknown;
    const cell: Ref = {
        get value() {
            exchanged.push(exchangeStrings());
            return "seed:";
        },
        set value(value: unknown) {
            written = value;
        },
    };

    append("outer ♥ text", cell);

    expect(written).toBe("seed:outer ♥ text");
    expect(exchanged).toEqual([exchangeStrings()]);
});

test("a callback receives and returns strings while the call that runs it keeps its own", () => {
    const received: string[] = [];

    const joined = relay("outer", "inner ♥", (text) => {
        received.push(text);
        const nested = relay(
            "nested outer",
            "nested inner",
            (nestedText) => `${nestedText}!${exchangeStrings().length}`,
        );
        received.push(nested);

        return `${text.toUpperCase()}:${exchangeStrings().length}`;
    });

    expect(received).toEqual(["inner ♥", "nested outer|nested inner|nested inner!5"]);
    expect(joined).toBe("outer|inner ♥|INNER ♥:5");
});

test("strings and string arrays larger than the shared buffer cross whole", () => {
    const long = "é".repeat(50_000);
    const items = Array.from({ length: 20_000 }, (_, index) => `item ${index}`);

    expect(GLib.strdup(long)).toBe(long);
    expect(GLib.strsplit(items.join(","), ",", -1)).toEqual(items);
    expect(GLib.strjoinv(",", items)).toBe(items.join(","));
    expect(GLib.strjoinv(",", ["", "a", ""])).toBe(",a,");
    expect(GLib.strjoinv(",", [])).toBe("");
});

test("a fixed-length string reference copies the string a call encodes into a buffer of that length", () => {
    const strlcpy = t.bind(
        "libglib-2.0.so.0",
        "g_strlcpy",
        [t.ref(t.string("borrowed", 8), true), t.string(), t.uint64],
        t.uint64,
    );
    const destination: Ref = { value: "seed" };

    expect(strlcpy(destination, "copied text", 8)).toBe(11);
    expect(destination.value).toBe("copied ");
});
