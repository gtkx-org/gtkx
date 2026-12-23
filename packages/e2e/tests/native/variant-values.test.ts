import * as GLib from "@gtkx/gi/glib";
import { expect, test } from "vitest";
import { expectReleased } from "./helpers/memory.js";

const VALUES: [typeString: string, value: unknown, text: string][] = [
    [
        "(bynqiuhdxtsog)",
        [true, 255, -32768, 65535, -5, 4294967295, 3, 1.5, -(2n ** 63n), 2n ** 64n - 1n, "héllo", "/a/b", "a{sv}"],
        "(true, 0xff, -32768, 65535, -5, 4294967295, 3, 1.5, -9223372036854775808, 18446744073709551615, " +
            "'héllo', '/a/b', 'a{sv}')",
    ],
    ["()", [], "()"],
    ["a(ss)", [], "[]"],
    ["a()", [[], []], "[(), ()]"],
    ["an", [-1, 2], "[-1, 2]"],
    [
        "a(s(ias)mu)",
        [
            ["one", [1, ["x", "y"]], null],
            ["two", [2, []], 7],
        ],
        "[('one', (1, ['x', 'y']), nothing), ('two', (2, []), 7)]",
    ],
    ["mms", "inner", "'inner'"],
    ["{sai}", ["key", [1, 2]], "{'key', [1, 2]}"],
    ["a{ya{sb}}", { 1: { on: true }, 2: {} }, "{0x01: {'on': true}, 0x02: {}}"],
    ["aay", [new Uint8Array([1, 2]), new Uint8Array()], "[[0x01, 0x02], []]"],
];

test.each(VALUES)("a variant of type %s packs a value and unpacks the same one", (typeString, value, text) => {
    const variant = new GLib.Variant(typeString, value);

    expect(variant.print(false)).toBe(text);
    expect(variant.deepUnpack()).toEqual(value);
    expect(variant.recursiveUnpack()).toEqual(value);
});

test.each<[typeString: string, value: unknown]>([
    ["(y)", [256]],
    ["an", [40000]],
    ["(u)", [-1]],
    ["(i)", [1.5]],
    ["(t)", [2 ** 53]],
    ["as", ["valid", 5]],
    ["(s)", ["nul\0"]],
    ["(s)", [null]],
    ["(o)", ["relative/path"]],
    ["a{sg}", { key: "(" }],
    ["(v)", ["text"]],
    ["(ss)", ["one"]],
    ["{ss}", ["one", "two", "three"]],
    ["a{ss}", ["one"]],
    ["(as)", ["one"]],
])("a variant of type %s refuses %j", (typeString, value) => {
    expect(() => new GLib.Variant(typeString, value)).toThrow(Error);
});

test("variants packed into and unpacked from a container keep their values, and are released", async () => {
    await expectReleased(() => {
        const packed = [new GLib.Variant("s", "text"), new GLib.Variant("(as)", [["nested"]])] as const;
        const variant = new GLib.Variant("(va{sv})", [packed[0], { key: packed[1] }]);
        const [first, { key }] = variant.deepUnpack();

        expect([first.unpack(), key?.deepUnpack()]).toEqual(["text", [["nested"]]]);
        expect(variant.recursiveUnpack()).toEqual(["text", { key: [["nested"]] }]);
        expect(variant.unpack().map((child) => child.getTypeString())).toEqual(["v", "a{sv}"]);

        return [...packed, variant, first, ...(key === undefined ? [] : [key])];
    });
});
