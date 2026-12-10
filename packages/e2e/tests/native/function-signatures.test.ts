import { compileDescriptor, bindFunction, call, createFunction, init, openLibrary, resolveSymbol } from "@gtkx/native";
import { expect, test } from "vitest";

const glib = openLibrary("libglib-2.0.so.0");
const glibSymbol = (name: string) => {
    const symbol = resolveSymbol(glib, name, false);
    if (symbol == null) throw new Error(`Missing ${name}`);
    return symbol;
};
const bytes = (ownership: "borrowed" | "full", isText?: boolean) =>
    compileDescriptor({
        kind: "bytes",
        ownership,
        hasOwnedStorage: false,
        ...(isText === undefined ? {} : { isText }),
    });
const encoder = new TextEncoder();
const decoder = new TextDecoder();

test("one function signature calls both a library symbol and an owned JavaScript callback", () => {
    const signature = bindFunction(
        [compileDescriptor({ kind: "int32" })],
        compileDescriptor({ kind: "int32" }),
        "integer operation",
        { argOrder: [0] },
    );
    const absolute = resolveSymbol(openLibrary("libc.so.6"), "abs", false);
    if (absolute == null) throw new Error("Missing libc abs");
    const triple = createFunction(signature, (value: number) => value * 3, { kind: "pointer" });

    expect(call(signature, absolute, [-7])).toBe(7);
    expect(call(signature, triple, [7])).toBe(21);
    expect(call(signature, absolute, [-9])).toBe(9);
    expect(call(signature, triple, [-9])).toBe(-27);
});

test("a shared callback signature preserves reordered integer and floating arguments", () => {
    const signature = bindFunction(
        [compileDescriptor({ kind: "int32" }), compileDescriptor({ kind: "float64" })],
        compileDescriptor({ kind: "float64" }),
        "reordered callback",
        { argOrder: [1, 0] },
    );
    const subtract = createFunction(signature, (integer: number, fraction: number) => integer - fraction, {
        kind: "pointer",
    });

    expect(call(signature, subtract, [5, 0.75])).toBe(4.25);
});

test("calling a callback signature with an implicit error argument is rejected", () => {
    const signature = bindFunction(
        [compileDescriptor({ kind: "int32" })],
        compileDescriptor({ kind: "int32" }),
        "throwing callback",
        { argOrder: [0] },
        { canThrow: true },
    );
    const callback = createFunction(signature, (value: number) => value, { kind: "pointer" });

    expect(() => call(signature, callback, [17])).toThrow(/implicit error argument/);
});

test("variadic call signatures cannot create native callback trampolines", () => {
    const signature = bindFunction(
        [compileDescriptor({ kind: "int32" }), compileDescriptor({ kind: "float64" })],
        compileDescriptor({ kind: "void" }),
        "variadic callback",
        {
            argOrder: [0, 1],
            fixedArgCount: 1,
        },
    );

    expect(() => createFunction(signature, () => undefined, { kind: "pointer" })).toThrow(/variadic/);
});

test.each([
    { kind: "object", ownership: "borrowed", isCallScoped: false, typeResolver: 17 },
    {
        kind: "struct",
        ownership: "full",
        isCallerAllocated: false,
        isInline: false,
        isValueSafe: false,
        freeResolver: "g_free",
    },
])("rejects a non-callable $kind lifecycle resolver during descriptor compilation", (descriptor) => {
    expect(() => {
        Reflect.apply(compileDescriptor, undefined, [descriptor]);
    }).toThrow(/lifecycle resolver must be a function/);
});

test("a string array argument is one buffer that holds each string followed by a NUL", () => {
    const strjoinv = bindFunction(
        [
            bytes("borrowed"),
            compileDescriptor({
                kind: "array",
                arrayKind: "array",
                itemDescriptor: { kind: "bytes", ownership: "borrowed", hasOwnedStorage: false },
                ownership: "borrowed",
                elementOwnership: "separate",
                isBytes: false,
                isCallerAllocated: false,
                isZeroTerminated: true,
            }),
        ],
        bytes("full"),
        "g_strjoinv",
        { argOrder: [0, 1] },
    );
    const join = (packed: Uint8Array) =>
        decoder.decode(call(strjoinv, glibSymbol("g_strjoinv"), [encoder.encode(","), packed]) as Uint8Array);

    expect(join(encoder.encode("a\0\0b ♥\0"))).toBe("a,,b ♥");
    expect(join(new Uint8Array())).toBe("");
    expect(() => join(encoder.encode("a\0b"))).toThrow();
});

test("a text result reaches JavaScript as the offset of a terminated copy in the buffer init returns", () => {
    const buffer = init(4);
    const strdup = bindFunction([bytes("borrowed")], bytes("full", true), "g_strdup", { argOrder: [0] });
    const offset = call(strdup, glibSymbol("g_strdup"), [encoder.encode("héllo ♥")]) as number;

    expect(buffer.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(decoder.decode(buffer.subarray(offset, buffer.indexOf(0, offset)))).toBe("héllo ♥");
});
