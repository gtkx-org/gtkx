import * as GLib from "@gtkx/gi/glib";
import { expect, test } from "vitest";

const NOT_NORMAL_STRING = new Uint8Array([0x41, 0x42, 0x43, 0x44]);

test("a variant built from bytes reads data in normal form", () => {
    const variant = GLib.Variant.newFromBytes(new GLib.VariantType("s"), new Uint8Array([0x41, 0x42, 0x00]));

    expect(variant.getString()).toEqual(["AB", 2]);
});

test("a variant built from bytes reads data that is not in normal form as its type's default", () => {
    const type = new GLib.VariantType("s");

    expect(GLib.Variant.newFromBytes(type, NOT_NORMAL_STRING).getString()).toEqual(["", 0]);
    expect(GLib.Variant.newFromBytes(type, NOT_NORMAL_STRING, true).getString()).toEqual(["", 0]);
});
