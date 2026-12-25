import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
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
            formatted.push(`${this.toString()} ${Gio.SocketFamily[this.family]}`);

            return isInitialized;
        }
    },
    { typeName: "GtkxRuntimeFormattingMask" },
);

const CorrectingMask = registerClass(
    class CorrectingMask extends Gio.InetAddressMask {
        override vfuncInit(cancellable: Gio.Cancellable | null): boolean {
            try {
                return super.vfuncInit(cancellable);
            } catch {
                formatted.push(`${this.toString()} ${this.length}`);
                this.length = 32;

                return super.vfuncInit(cancellable);
            }
        }
    },
    { typeName: "GtkxRuntimeCorrectingMask" },
);

const LabeledSocket = registerClass(
    class LabeledSocket extends Gio.Socket {
        declare label: string;

        override get blocking(): boolean {
            return false;
        }
    },
    {
        typeName: "GtkxRuntimeLabeledSocket",
        properties: {
            label: GObject.paramSpecString("label", null, null, "", GObject.ParamFlags.READWRITE),
            blocking: GObject.ParamSpec.override("blocking", Gio.Socket),
        },
    },
);

const PlainSocket = registerClass(class PlainSocket extends Gio.Socket {}, { typeName: "GtkxRuntimePlainSocket" });

const socketProps = {
    family: Gio.SocketFamily.IPV4,
    type: Gio.SocketType.STREAM,
    protocol: Gio.SocketProtocol.TCP,
};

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

test("the signals and property writes of an object work before init", () => {
    const mask = new NetworkMask(maskProps("10.0.0.0", 8));
    const changed: (string | null)[] = [];
    mask.on("notify", (pspec: GObject.ParamSpec) => {
        changed.push(pspec.name);
    });

    mask.length = 16;

    expect(changed).toEqual(["length"]);
    expect(mask.init(null)).toBe(true);
    expect(mask.toString()).toBe("10.0.0.0/16");
});

test("an override of vfuncInit can call the library's methods and read its properties", () => {
    const mask = new FormattingMask(maskProps("10.0.0.0", 8));

    expect(mask.init(null)).toBe(true);
    expect(formatted.splice(0)).toEqual(["10.0.0.0/8 IPV4"]);
});

test("an override of vfuncInit can use the object after the library's vfuncInit fails", () => {
    const mask = new CorrectingMask(maskProps("192.168.1.1", 16));

    expect(mask.init(null)).toBe(true);
    expect(formatted.splice(0)).toEqual(["192.168.1.1/16 16"]);
    expect(mask.toString()).toBe("192.168.1.1");
});

test("the init of the interface's prototype initializes an object", () => {
    const mask = new NetworkMask(maskProps("10.0.0.0", 8));

    expect(Gio.Initable.prototype.init.call(mask, null)).toBe(true);
    expect(mask.toString()).toBe("10.0.0.0/8");
});

test.each<[string, (socket: Gio.Socket) => unknown]>([
    ["its accessor", (socket) => socket.blocking],
    ["GObject.getProperty", (socket) => GObject.getProperty(socket, "blocking")],
    ["getProperty", (socket) => socket.getProperty("blocking", new GObject.Value())],
    ["getv", (socket) => socket.getv(["blocking"])],
    [
        "a binding with SYNC_CREATE",
        (socket) =>
            socket.bindProperty("blocking", new Gio.SocketClient(), "enable-proxy", GObject.BindingFlags.SYNC_CREATE),
    ],
])("%s reads a property of the library only once init succeeds", (_, read) => {
    const socket = new PlainSocket(socketProps);

    expect(() => read(socket)).toThrow(Error);
    expect(socket.init(null)).toBe(true);
    expect(() => read(socket)).not.toThrow();
});

test("a construct-only property can be read before init only when the constructor was given it", () => {
    const socket = new PlainSocket(socketProps);

    expect([socket.family, GObject.getProperty(socket, "protocol")]).toEqual([
        Gio.SocketFamily.IPV4,
        Gio.SocketProtocol.TCP,
    ]);
    expect(() => socket.fd).toThrow(Error);
    expect(socket.init(null)).toBe(true);
    expect(socket.fd).toBeGreaterThanOrEqual(0);
});

test("the properties a registered class declares or redeclares can be read before init", () => {
    const socket = new LabeledSocket(socketProps);
    socket.label = "control";

    expect([socket.label, GObject.getProperty(socket, "label")]).toEqual(["control", "control"]);
    expect([socket.blocking, GObject.getProperty(socket, "blocking")]).toEqual([false, false]);
});
