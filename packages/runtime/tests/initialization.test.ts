import * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { expect, test } from "vitest";

const formatted: string[] = [];

const NetworkMask = registerClass(class NetworkMask extends Gio.InetAddressMask {}, {
    typeName: "GtkxRuntimeNetworkMask",
});

const HostMask = registerClass(class HostMask extends NetworkMask {}, { typeName: "GtkxRuntimeHostMask" });

const FormattingMask = registerClass(
    class FormattingMask extends Gio.InetAddressMask {
        override vfuncInit(cancellable: Gio.Cancellable | null): boolean {
            const isInitialized = super.vfuncInit(cancellable);
            formatted.push(this.toString());

            return isInitialized;
        }
    },
    { typeName: "GtkxRuntimeFormattingMask" },
);

const maskProps = (address: string, length: number) => ({ address: Gio.InetAddress.newFromString(address), length });

test.each([
    ["a registered class", NetworkMask],
    ["a class that extends a registered one", HostMask],
])("the library's methods throw on an instance of %s until init succeeds", (_, Mask) => {
    const mask = new Mask(maskProps("192.168.1.1", 16));

    expect(() => mask.toString()).toThrow(Error);
    expect(() => mask.init(null)).toThrow(Error);
    expect(() => mask.toString()).toThrow(Error);

    mask.length = 32;

    expect(mask.init(null)).toBe(true);
    expect(mask.toString()).toBe("192.168.1.1");
});

test("the properties and signals of an object work before init", () => {
    const mask = new NetworkMask(maskProps("10.0.0.0", 8));
    const changed: (string | null)[] = [];
    mask.on("notify", (pspec: GObject.ParamSpec) => {
        changed.push(pspec.name);
    });

    mask.length = 16;

    expect([mask.length, mask.address?.toString()]).toEqual([16, "10.0.0.0"]);
    expect(changed).toEqual(["length"]);
});

test("an override of vfuncInit can call the library's methods", () => {
    const mask = new FormattingMask(maskProps("10.0.0.0", 8));

    expect(mask.init(null)).toBe(true);
    expect(formatted).toEqual(["10.0.0.0/8"]);
});

test("the init of the interface's prototype initializes an object", () => {
    const mask = new NetworkMask(maskProps("10.0.0.0", 8));

    expect(Gio.Initable.prototype.init.call(mask, null)).toBe(true);
    expect(mask.toString()).toBe("10.0.0.0/8");
});
