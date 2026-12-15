import * as GLib from "@gtkx/gi/glib";
import { assert, expect, test } from "vitest";

const NOT_NORMAL_STRING = new Uint8Array([0x41, 0x42, 0x43, 0x44]);

test("a variant built from bytes reads data in normal form", () => {
    const variant = GLib.Variant.newFromBytes(new GLib.VariantType("s"), new Uint8Array([0x41, 0x42, 0x00]));

    expect(variant.getString()).toEqual(["AB", 2]);
});

test("a variant built from bytes reads data that is not in normal form as its type's default", () => {
    const type = new GLib.VariantType("s");
    const claimedTrusted: unknown = Reflect.apply(GLib.Variant.newFromBytes, GLib.Variant, [
        type,
        NOT_NORMAL_STRING,
        true,
    ]);
    assert(claimedTrusted instanceof GLib.Variant);

    expect(GLib.Variant.newFromBytes(type, NOT_NORMAL_STRING).getString()).toEqual(["", 0]);
    expect(claimedTrusted.getString()).toEqual(["", 0]);
});
