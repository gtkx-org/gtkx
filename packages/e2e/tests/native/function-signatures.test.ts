import {
    compileDescriptor,
    bindFunction,
    bindCall,
    createFunction,
    init,
    openLibrary,
    resolveSymbol,
} from "@gtkx/native";
import { expect, test } from "vitest";

const glib = openLibrary("libglib-2.0.so.0");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const glibSymbol = (name: string) => {
    const symbol = resolveSymbol(glib, name, false);

    if (symbol == null) {
        throw new Error(`Missing ${name}`);
    }

    return symbol;
};

const bytes = (ownership: "borrowed" | "full", isText?: boolean) =>
    compileDescriptor({
        kind: "bytes",
        ownership,
        ...(isText === undefined ? {} : { isText }),
    });

test("one function signature calls both a library symbol and an owned JavaScript callback", () => {
    const signature = bindFunction(
        [compileDescriptor({ kind: "int32" })],
        compileDescriptor({ kind: "int32" }),
        "integer operation",
        { argOrder: [0] },
    );

    const absolute = resolveSymbol(openLibrary("libc.so.6"), "abs", false);

    if (absolute == null) {
        throw new Error("Missing libc abs");
    }

    const triple = createFunction(signature, (value: number) => value * 3, { kind: "pointer" });
    expect(bindCall(signature, absolute)(undefined, undefined, -7)).toBe(7);
    expect(bindCall(signature, triple)(undefined, undefined, 7)).toBe(21);
    expect(bindCall(signature, absolute)(undefined, undefined, -9)).toBe(9);
    expect(bindCall(signature, triple)(undefined, undefined, -9)).toBe(-27);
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

    expect(bindCall(signature, subtract)(undefined, undefined, 5, 0.75)).toBe(4.25);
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
    expect(() => bindCall(signature, callback)(undefined, undefined, 17)).toThrow();
});

test("a completion index must name a one-shot callback argument", () => {
    expect(() =>
        bindFunction([compileDescriptor({ kind: "int32" })], compileDescriptor({ kind: "int32" }), "abs", {
            argOrder: [0],
            completionIndex: 0,
        }),
    ).toThrow();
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

    expect(() => createFunction(signature, () => undefined, { kind: "pointer" })).toThrow();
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
    }).toThrow();
});

test("a string array argument is one buffer that holds each string followed by a NUL", () => {
    const strjoinv = bindFunction(
        [
            bytes("borrowed"),
            compileDescriptor({
                kind: "array",
                arrayKind: "array",
                itemDescriptor: { kind: "bytes", ownership: "borrowed" },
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
        decoder.decode(
            bindCall(strjoinv, glibSymbol("g_strjoinv"))(
                undefined,
                undefined,
                encoder.encode(","),
                packed,
            ) as Uint8Array,
        );

    expect(join(encoder.encode("a\0\0b ♥\0"))).toBe("a,,b ♥");
    expect(join(new Uint8Array())).toBe("");
    expect(() => join(encoder.encode("a\0b"))).toThrow();
});

test("a text array result of eight or more strings reaches JavaScript as one text that holds them separated by NULs", () => {
    const buffer = init(4);

    const strsplit = bindFunction(
        [bytes("borrowed"), bytes("borrowed"), compileDescriptor({ kind: "int32" })],
        compileDescriptor({
            kind: "array",
            arrayKind: "array",
            itemDescriptor: { kind: "bytes", ownership: "full", isText: true },
            ownership: "full",
            elementOwnership: "separate",
            isBytes: false,
            isCallerAllocated: false,
            isZeroTerminated: true,
        }),
        "g_strsplit",
        { argOrder: [0, 1, 2] },
    );

    const split = (text: string) =>
        bindCall(strsplit, glibSymbol("g_strsplit"))(
            undefined,
            undefined,
            encoder.encode(text),
            encoder.encode(","),
            -1,
        );

    const offset = split("a,,b ♥,c,d,e,f,g") as number;
    const length = new DataView(buffer.buffer).getUint32(offset, true);
    const large = Array.from({ length: 8 }, () => "x".repeat(10_000)).join(",");
    const beyondBuffer = split(large);
    expect(decoder.decode(buffer.subarray(offset + 4, offset + 4 + length))).toBe("a\0\0b ♥\0c\0d\0e\0f\0g");
    expect(beyondBuffer).toBeInstanceOf(Uint8Array);
    expect(decoder.decode(beyondBuffer as Uint8Array)).toBe(large.replaceAll(",", "\0"));
    expect(Array.isArray(split("a,b"))).toBe(true);
    expect(split("")).toEqual([]);
});

test("a number array result of eight or more numbers reaches JavaScript as a typed array of them", () => {
    const toUcs4 = bindFunction(
        [
            bytes("borrowed"),
            compileDescriptor({ kind: "bigint64", isDirectWord: false }),
            compileDescriptor({ kind: "biguint64", isDirectWord: false }),
        ],
        compileDescriptor({
            kind: "array",
            arrayKind: "array",
            itemDescriptor: { kind: "uint32" },
            ownership: "full",
            elementOwnership: "separate",
            isBytes: false,
            isCallerAllocated: false,
            isZeroTerminated: true,
        }),
        "g_utf8_to_ucs4_fast",
        { argOrder: [0, 1, 2] },
    );

    const decode = (text: string) =>
        bindCall(toUcs4, glibSymbol("g_utf8_to_ucs4_fast"))(undefined, undefined, encoder.encode(text), -1n, 0n);

    const text = "héllo ♥ wörld";
    const codepoints = decode(text);
    expect(codepoints).toBeInstanceOf(Uint32Array);
    expect([...(codepoints as Uint32Array)]).toEqual([...text].map((character) => character.codePointAt(0)));
    expect(decode("h♥")).toEqual([0x68, 0x2665]);
});

test("a text result reaches JavaScript as the offset of a terminated copy in the buffer init returns", () => {
    const buffer = init(4);
    const strdup = bindFunction([bytes("borrowed")], bytes("full", true), "g_strdup", { argOrder: [0] });
    const offset = bindCall(strdup, glibSymbol("g_strdup"))(undefined, undefined, encoder.encode("héllo ♥")) as number;
    expect(buffer.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(decoder.decode(buffer.subarray(offset, buffer.indexOf(0, offset)))).toBe("héllo ♥");
});
