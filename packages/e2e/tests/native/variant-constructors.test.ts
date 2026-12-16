import * as GLib from "@gtkx/gi/glib";
import { expect, test } from "vitest";

const INVALID_OBJECT_PATHS = ["not a path", "", "/org//bad", "/org/gtkx/Probe/", "org/gtkx/Probe", "/org/gtkx/Probe!"];
const INVALID_SIGNATURES = ["not a signature", "(", "a", "a{sv", "(ms*)x", "zz"];

test("object path constructors return variants for valid paths", () => {
    const path = "/org/gtkx/Probe";
    const variant = GLib.Variant.newObjectPath(path);

    expect(variant).toBeInstanceOf(GLib.Variant);
    expect(variant.getTypeString()).toBe("o");
    expect(variant.getString()).toEqual([path, path.length]);
});

test("signature constructors return variants for valid signatures", () => {
    const signature = "a{sv}";
    const variant = GLib.Variant.newSignature(signature);

    expect(variant).toBeInstanceOf(GLib.Variant);
    expect(variant.getTypeString()).toBe("g");
    expect(variant.getString()).toEqual([signature, signature.length]);
});

test.each(INVALID_OBJECT_PATHS)("object path constructors refuse %j", (path) => {
    expect(() => GLib.Variant.newObjectPath(path)).toThrow(`"${path}" is not a valid GVariant object path`);
});

test.each(INVALID_SIGNATURES)("signature constructors refuse %j", (signature) => {
    expect(() => GLib.Variant.newSignature(signature)).toThrow(`"${signature}" is not a valid GVariant type signature`);
});

test("object path and signature constructors refuse values that are not strings", () => {
    // @ts-expect-error a number is not an object path
    expect(() => GLib.Variant.newObjectPath(42)).toThrow('"42" is not a valid GVariant object path');
    // @ts-expect-error null is not a signature
    expect(() => GLib.Variant.newSignature(null)).toThrow('"null" is not a valid GVariant type signature');
});

test("variant construction keeps validating object paths and signatures", () => {
    expect(new GLib.Variant("o", "/org/gtkx/Probe").getString()[0]).toBe("/org/gtkx/Probe");
    expect(new GLib.Variant("g", "a{sv}").getString()[0]).toBe("a{sv}");
    expect(() => new GLib.Variant("o", "not a path")).toThrow('"not a path" is not a valid GVariant object path');
    expect(() => new GLib.Variant("g", "not a signature")).toThrow(
        '"not a signature" is not a valid GVariant type signature',
    );
});
