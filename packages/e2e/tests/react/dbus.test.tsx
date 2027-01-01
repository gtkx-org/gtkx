import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { once, registerClass } from "@gtkx/runtime";
import { execFile, execFileSync } from "node:child_process";
import { once as onceEmitted } from "node:events";
import { closeSync, constants, fstatSync, mkdtempDisposableSync, openSync, readFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import "@gtkx/react";
import { promisify } from "node:util";
import { future } from "virtual:gtkx-config";
import { afterEach, describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import { openConnection } from "../helpers/dbus.js";

type ShapesState = { count: number; title: string; secret: string; failRead: boolean };

const SHAPES_XML = `<node>
  <!-- Every argument shape the helpers pack and unpack -->
  <interface name="com.example.Shapes">
    <method name="Ping"/>
    <method name="Echo">
      <arg type="v" name="value" direction="in"/>
      <arg type="a{sv}" name="options" direction="in"/>
      <arg type="ay" name="bytes" direction="in"/>
      <arg type="x" name="big" direction="in"/>
      <arg type="v" name="value" direction="out"/>
      <arg type="a{sv}" name="options" direction="out"/>
      <arg type="ay" name="bytes" direction="out"/>
      <arg type="x" name="big" direction="out"/>
    </method>
    <method name="Describe">
      <arg type="s" name="word" direction="in"/>
      <arg type="s" name="upper" direction="out"/>
      <arg type="u" name="length" direction="out"/>
    </method>
    <method name="Later">
      <arg type="u" name="delay" direction="in"/>
      <arg type="u" name="delay" direction="out"/>
    </method>
    <method name="Fail">
      <arg type="s" name="errorName" direction="in"/>
    </method>
    <method name="Sender">
      <arg type="s" name="sender" direction="out"/>
    </method>
    <method name="Measure">
      <arg type="h" name="file" direction="in"/>
      <arg type="t" name="size" direction="out"/>
    </method>
    <method name="Open">
      <arg type="h" name="file" direction="out"/>
    </method>
    <property name="Count" type="u" access="read"/>
    <property name="Title" type="s" access="readwrite"/>
    <property name="Secret" type="s" access="write"/>
    <signal name="Moved">
      <arg type="i" name="x"/>
      <arg type="i" name="y"/>
      <arg type="a{sv}" name="details"/>
    </signal>
  </interface>
</node>`;

const NARROW_XML = `<node>
  <interface name="com.example.Shapes">
    <method name="Describe">
      <arg type="s" name="word" direction="in"/>
      <arg type="s" name="upper" direction="out"/>
    </method>
  </interface>
</node>`;

const COUNTER_XML = `<node>
  <interface name="com.example.Counter">
    <method name="Increment">
      <arg type="u" name="step" direction="in"/>
      <arg type="u" name="value" direction="out"/>
    </method>
    <property name="Value" type="u" access="read"/>
  </interface>
</node>`;

const PLAYLIST_XML = `<node>
  <interface name="com.example.Playlist">
    <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="invalidates"/>
    <property name="Tracks" type="as" access="read"/>
    <property name="Title" type="s" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="true"/>
    </property>
  </interface>
  <interface name="com.example.Queue">
    <property name="Next" type="s" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="invalidates"/>
    </property>
  </interface>
</node>`;

const DECK_XML = `<node>
  <interface name="com.example.Deck">
    <method name="Describe">
      <arg type="s" name="title" direction="out"/>
    </method>
    <property name="Title" type="s" access="read"/>
    <property name="Tracks" type="as" access="read"/>
    <property name="Artwork" type="s" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="invalidates"/>
    </property>
    <property name="Position" type="x" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="false"/>
    </property>
    <property name="Identity" type="s" access="read">
      <annotation name="org.freedesktop.DBus.Property.EmitsChangedSignal" value="const"/>
    </property>
  </interface>
</node>`;

const LOCKS_XML = `<node>
  <interface name="com.example.Locks">
    <method name="Take">
      <arg type="h" name="lock" direction="out"/>
    </method>
  </interface>
</node>`;

const BUS_XML = `<node>
  <interface name="org.freedesktop.DBus">
    <method name="RequestName">
      <arg type="s" direction="in"/>
      <arg type="u" direction="in"/>
      <arg type="u" direction="out"/>
    </method>
    <method name="ReleaseName">
      <arg type="s" direction="in"/>
      <arg type="u" direction="out"/>
    </method>
  </interface>
</node>`;

const SHAPES_PATH = "/com/example/Shapes";
const SHAPES = "com.example.Shapes";
const COUNTER_PATH = "/com/example/Counter";
const COUNTER = "com.example.Counter";
const LOCKS_PATH = "/com/example/Locks";
const LOCKS = "com.example.Locks";
const FAILED = "org.freedesktop.DBus.Error.Failed";
const THIS_FILE = fileURLToPath(import.meta.url);
const CLIENT_FIXTURE = fileURLToPath(new URL("../fixtures/dbus-client.ts", import.meta.url));
const TSX_LOADER = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;
const cleanups: (() => void)[] = [];

const connect = async (): Promise<Gio.DBusConnection> => {
    const connection = await openConnection();

    cleanups.push(() => {
        connection.closeSync(null);
    });

    return connection;
};

const observeGioCriticals = (): string[] => {
    const criticals: string[] = [];

    const handlerId = GLib.logSetHandler("GLib-GIO", GLib.LogLevelFlags.LEVEL_CRITICAL, (_domain, _level, message) => {
        criticals.push(message);
    });

    cleanups.push(() => {
        GLib.logRemoveHandler("GLib-GIO", handlerId);
    });

    return criticals;
};

const disposeAfterTest = (disposable: Disposable): void => {
    cleanups.push(() => {
        disposable[Symbol.dispose]();
    });
};

const rejection = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
        await promise;
    } catch (error) {
        return error;
    }

    throw new Error("Expected the promise to reject");
};

const getRemoteError = async (promise: Promise<unknown>): Promise<string | null> => {
    const error = await rejection(promise);

    if (!(error instanceof GLib.Error)) {
        throw error;
    }

    return Gio.DBusError.getRemoteError(error);
};

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const immediately = (promise: Promise<unknown>): Promise<unknown> => Promise.race([promise, settle()]);

const collectUntil = async (isDone: () => boolean): Promise<boolean> => {
    if (globalThis.gc === undefined) {
        throw new Error("D-Bus lifetime tests require --expose-gc");
    }

    for (let round = 0; round < 30 && !isDone(); round++) {
        await settle();
        globalThis.gc();
        await settle();
    }

    return isDone();
};

const exportShapes = async (state: ShapesState = { count: 3, title: "first", secret: "", failRead: false }) => {
    const service = await connect();

    const shapes = Gio.exportDBusObject(service, SHAPES_PATH, SHAPES_XML, SHAPES, {
        Ping() {},
        Echo(value, options, bytes, big) {
            return [value, options, bytes, big];
        },
        Describe(word) {
            return [word.toUpperCase(), word.length];
        },
        async Later(delay) {
            await new Promise((resolve) => setTimeout(resolve, delay));

            return delay;
        },
        Fail(errorName) {
            throw errorName === "" ? new Error("plain") : Gio.DBusError.newForDbusError(errorName, "custom");
        },
        Sender(invocation) {
            return invocation.getSender() ?? "";
        },
        Measure(file, invocation) {
            const fd = invocation.getMessage().getUnixFdList()?.get(file);

            if (fd === undefined) {
                throw new Error("No file descriptors");
            }

            try {
                return fstatSync(fd).size;
            } finally {
                closeSync(fd);
            }
        },
        Open() {
            return [0, Gio.UnixFDList.newFromArray([openSync(THIS_FILE, "r")])];
        },
        get Count() {
            if (state.failRead) {
                throw new Error("unreadable");
            }

            return state.count;
        },
        get Title() {
            return state.title;
        },
        set Title(title) {
            if (title === "") {
                throw new Error("empty");
            }

            state.title = title;
            shapes.emitPropertyChanged("Title");
        },
        set Secret(secret: string) {
            state.secret = secret;
        },
    });

    disposeAfterTest(shapes);

    return { service, shapes, state };
};

const shapesProxy = async (service: Gio.DBusConnection, client?: Gio.DBusConnection) =>
    Gio.createDBusProxy(client ?? (await connect()), service.getUniqueName() ?? "", SHAPES_PATH, SHAPES_XML, SHAPES);

const exportCounter = (service: Gio.DBusConnection) => {
    let value = 0;

    return Gio.exportDBusObject(service, COUNTER_PATH, COUNTER_XML, COUNTER, {
        Increment(step) {
            value += step;

            return value;
        },
        get Value() {
            return value;
        },
    });
};

const exportLocks = async (take: () => unknown) => {
    const service = await connect();
    const xml: string = LOCKS_XML;
    disposeAfterTest(Gio.exportDBusObject(service, LOCKS_PATH, xml, LOCKS, { Take: take }));

    return Gio.createDBusProxy(await connect(), service.getUniqueName(), LOCKS_PATH, LOCKS_XML, LOCKS);
};

const closeDescriptors = (fdList: Gio.UnixFDList | null): void => {
    for (const descriptor of fdList?.stealFds() ?? []) {
        closeSync(descriptor);
    }
};

const openFifo = () => {
    const directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-dbus-"));

    cleanups.push(() => {
        directory.remove();
    });

    const path = join(directory.path, "fifo");
    execFileSync("mkfifo", [path]);
    const reader = new Socket({ fd: openSync(path, constants.O_RDONLY | constants.O_NONBLOCK), writable: false });

    return {
        openWriter: () => {
            const fdList = Gio.UnixFDList.newFromArray([openSync(path, constants.O_WRONLY)]);

            cleanups.push(() => {
                closeDescriptors(fdList);
            });

            return fdList;
        },
        writersClosed: onceEmitted(reader.resume(), "end"),
    };
};

const connectToPeer = async (serve: (connection: Gio.DBusConnection) => void): Promise<Gio.DBusConnection> => {
    const server = Gio.DBusServer.newSync(
        `unix:tmpdir=${GLib.getTmpDir()}`,
        Gio.DBusServerFlags.NONE,
        Gio.dbusGenerateGuid(),
        null,
        null,
    );

    server.connect("new-connection", (connection) => {
        serve(connection);

        return true;
    });

    server.start();

    cleanups.push(() => {
        server.stop();
    });

    const client = await Gio.DBusConnection.newForAddress(
        server.getClientAddress(),
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT,
        null,
    );

    cleanups.push(() => {
        client.closeSync(null);
    });

    return client;
};

afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) {
        cleanup();
    }
});

describe("exportDBusObject and createDBusProxy", () => {
    it("unpacks arguments and packs results of every shape", async () => {
        const { service } = await exportShapes();
        const proxy = await shapesProxy(service);
        const nested = new GLib.Variant("as", ["a", "b"]);
        await expect(proxy.Ping()).resolves.toBeUndefined();

        const [value, options, bytes, big] = await proxy.Echo(
            nested,
            { scale: new GLib.Variant("d", 1.5) },
            new Uint8Array([0, 104, 255]),
            -(2n ** 62n),
        );

        expect(value.deepUnpack()).toEqual(["a", "b"]);
        expect(options.scale?.deepUnpack()).toBe(1.5);
        expect([...bytes]).toEqual([0, 104, 255]);
        expect(big).toBe(-(2n ** 62n));
        await expect(proxy.Describe("word")).resolves.toEqual(["WORD", 4]);
        await expect(proxy.Later(5)).resolves.toBe(5);
        await expect(proxy.Later(6, undefined)).resolves.toBe(6);
        expectTypeOf(proxy.Ping).returns.resolves.toBeVoid();

        expectTypeOf(proxy.Echo).returns.resolves.toEqualTypeOf<
            [GLib.Variant, Record<string, GLib.Variant>, GLib.VariantByteArray, bigint]
        >();

        expectTypeOf(proxy.Describe).parameters.toEqualTypeOf<[string, options?: Gio.DBusCallOptions]>();
        expectTypeOf(proxy.Describe).returns.resolves.toEqualTypeOf<[string, number]>();
        expectTypeOf(proxy).toExtend<Gio.DBusProxy>();
    });

    it("lets a client wait for as many replies as on a desktop's session bus", async () => {
        const { service } = await exportShapes();
        const proxy = await shapesProxy(service);
        const delays = Array.from({ length: 1000 }, () => 0);
        await expect(Promise.all(delays.map((delay) => proxy.Later(delay)))).resolves.toEqual(delays);
    });

    it("replies with the exact signature the XML declares", async () => {
        const { service } = await exportShapes();
        const client = await connect();

        const reply = await client.call(
            service.getUniqueName(),
            SHAPES_PATH,
            SHAPES,
            "Describe",
            new GLib.Variant("(s)", ["abc"]),
            new GLib.VariantType("(su)"),
            Gio.DBusCallFlags.NONE,
            -1,
        );

        expect(reply.deepUnpack()).toEqual(["ABC", 3]);
    });

    it("passes the invocation, with the sender and the file descriptors", async () => {
        const { service } = await exportShapes();
        const client = await connect();
        const proxy = await shapesProxy(service, client);
        const source = readFileSync(THIS_FILE);
        const fdList = new Gio.UnixFDList();
        const fd = openSync(THIS_FILE, "r");
        const handle = fdList.append(fd);
        closeSync(fd);
        await expect(proxy.Sender()).resolves.toBe(client.getUniqueName());
        await expect(proxy.Measure(handle, { fdList })).resolves.toBe(BigInt(source.byteLength));
        const [opened, received] = await proxy.Open();
        const receivedFd = received?.get(opened);
        expect(receivedFd).toBeTypeOf("number");
        expect(readFileSync(receivedFd ?? -1, "utf8")).toBe(source.toString("utf8"));
        closeSync(receivedFd ?? -1);
        expectTypeOf(proxy.Open).returns.resolves.toEqualTypeOf<[value: number, fdList: Gio.UnixFDList | null]>();
    });

    it("replies Failed for a thrown error and keeps the D-Bus name of a GLib.Error", async () => {
        const { service } = await exportShapes();
        const proxy = await shapesProxy(service);
        await expect(getRemoteError(proxy.Fail(""))).resolves.toBe(FAILED);
        await expect(getRemoteError(proxy.Fail("com.example.Error.Denied"))).resolves.toBe("com.example.Error.Denied");

        await expect(getRemoteError(proxy.Fail("org.freedesktop.DBus.Error.AccessDenied"))).resolves.toBe(
            "org.freedesktop.DBus.Error.AccessDenied",
        );
    });

    it("replies with the message of a thrown GLib.Error and its D-Bus name once", async () => {
        const { service } = await exportShapes();
        const proxy = await shapesProxy(service);

        for (const name of ["com.example.Error.Denied", "org.freedesktop.DBus.Error.AccessDenied"]) {
            await expect(proxy.Fail(name)).rejects.toHaveProperty(
                "message",
                Gio.DBusError.newForDbusError(name, "custom").message,
            );
        }
    });

    it("replies Failed when a promise rejects or a result does not fit the signature", async () => {
        const service = await connect();
        const xml: string = SHAPES_XML;

        const shapes = Gio.exportDBusObject(service, SHAPES_PATH, xml, SHAPES, {
            Ping: () => Promise.reject(new Error("later")),
            Echo: () => undefined,
            Describe: () => "not a pair",
            Later: (delay: number) => delay,
            Fail: () => "ignored",
            Sender: () => Promise.resolve(42),
            Measure: () => 0,
            Open: () => 0,
            Count: 0,
            Title: "",
            Secret: "",
        });

        disposeAfterTest(shapes);
        const proxy = await shapesProxy(service);
        await expect(getRemoteError(proxy.Ping())).resolves.toBe(FAILED);
        await expect(getRemoteError(proxy.Describe("x"))).resolves.toBe(FAILED);
        await expect(getRemoteError(proxy.Open())).resolves.toBe(FAILED);
        await expect(getRemoteError(proxy.Sender())).resolves.toBe(FAILED);
        await expect(proxy.Fail("")).resolves.toBeUndefined();
        await expect(proxy.Later(1)).resolves.toBe(1);

        expect(() => {
            shapes.emitSignal("Moved", 4, "west", {});
        }).toThrow(TypeError);

        expect(() => {
            shapes.emitSignal("Missing");
        }).toThrow(Error);
    });

    it("answers unknown members and arguments of the wrong type with the standard errors", async () => {
        const { service } = await exportShapes();
        const client = await connect();

        const call = (method: string, parameters: GLib.Variant) =>
            client.call(
                service.getUniqueName(),
                SHAPES_PATH,
                method.includes(".") ? "org.freedesktop.DBus.Properties" : SHAPES,
                method.replace("org.freedesktop.DBus.Properties.", ""),
                parameters,
                null,
                Gio.DBusCallFlags.NONE,
                -1,
            );

        await expect(getRemoteError(call("Missing", new GLib.Variant("()", [])))).resolves.toBe(
            "org.freedesktop.DBus.Error.UnknownMethod",
        );

        await expect(getRemoteError(call("Describe", new GLib.Variant("(u)", [1])))).resolves.toBe(
            "org.freedesktop.DBus.Error.InvalidArgs",
        );

        await expect(
            getRemoteError(call("org.freedesktop.DBus.Properties.Get", new GLib.Variant("(ss)", [SHAPES, "Missing"]))),
        ).resolves.toBe("org.freedesktop.DBus.Error.InvalidArgs");

        await expect(
            getRemoteError(call("org.freedesktop.DBus.Properties.Get", new GLib.Variant("(ss)", [SHAPES, "Secret"]))),
        ).resolves.toBe("org.freedesktop.DBus.Error.InvalidArgs");

        await expect(
            getRemoteError(
                call(
                    "org.freedesktop.DBus.Properties.Set",
                    new GLib.Variant("(ssv)", [SHAPES, "Count", new GLib.Variant("u", 1)]),
                ),
            ),
        ).resolves.toBe("org.freedesktop.DBus.Error.InvalidArgs");
    });

    it("reads, writes and reports properties", async () => {
        const { service, state } = await exportShapes();
        const proxy = await shapesProxy(service);
        expect(proxy.Count).toBe(3);
        expect(proxy.Title).toBe("first");
        expectTypeOf(proxy.Count).toEqualTypeOf<number | null>();
        expectTypeOf(proxy).not.toHaveProperty("Secret");
        const changed = once(proxy, "g-properties-changed");
        await proxy.setRemoteProperty("Title", "second");
        const [properties] = await changed;
        const unpacked = properties.deepUnpack<"a{sv}">();
        expect(Object.keys(unpacked)).toEqual(["Title"]);
        expect(unpacked.Title?.deepUnpack()).toBe("second");
        expect(proxy.Title).toBe("second");
        expect(state.title).toBe("second");
        await proxy.setRemoteProperty("Secret", "hidden");
        expect(state.secret).toBe("hidden");
        await expect(getRemoteError(proxy.setRemoteProperty("Title", ""))).resolves.toBe(FAILED);
        expect(proxy.Title).toBe("second");
    });

    it("reads the current value of a property that the service has not reported", async () => {
        const { service, state } = await exportShapes();
        const proxy = await shapesProxy(service);
        state.count = 8;
        expect(proxy.Count).toBe(3);
        const count = await proxy.getRemoteProperty("Count");
        expect(count).toBe(8);
        expectTypeOf(count).toEqualTypeOf<number>();
        expect(proxy.Count).toBe(3);
        state.failRead = true;
        await expect(getRemoteError(proxy.getRemoteProperty("Count"))).resolves.toBe(FAILED);

        // @ts-expect-error a client can only write Secret
        await expect(getRemoteError(proxy.getRemoteProperty("Secret"))).resolves.toBe(
            "org.freedesktop.DBus.Error.InvalidArgs",
        );

        // @ts-expect-error the interface declares no property Missing
        await expect(proxy.getRemoteProperty("Missing")).rejects.toThrow();
    });

    it("rejects a property value of another type than the XML declares", async () => {
        const { service } = await exportShapes();
        const xml = `<node><interface name="${SHAPES}"><property name="Count" type="s" access="read"/></interface></node>`;
        const options = { flags: Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES };

        const proxy = await Gio.createDBusProxy(
            await connect(),
            service.getUniqueName(),
            SHAPES_PATH,
            xml,
            SHAPES,
            options,
        );

        const error = await rejection(proxy.getRemoteProperty("Count"));

        expect(error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.INVALID_ARGUMENT)).toBe(
            true,
        );
    });

    it("replies Failed when a property getter throws", async () => {
        const { service } = await exportShapes({ count: 1, title: "", secret: "", failRead: true });
        const client = await connect();

        const read = client.call(
            service.getUniqueName(),
            SHAPES_PATH,
            "org.freedesktop.DBus.Properties",
            "Get",
            new GLib.Variant("(ss)", [SHAPES, "Count"]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
        );

        await expect(getRemoteError(read)).resolves.toBe(FAILED);
    });

    it("refuses the methods of a registered proxy before initAsync, and lets the handlers it runs call them", async () => {
        const { service } = await exportShapes();

        const ShapesProxy = registerClass(class ShapesProxy extends Gio.DBusProxy {}, {
            typeName: "GtkxInitializedShapesProxy",
        });

        const proxy = new ShapesProxy({
            gConnection: await connect(),
            gName: service.getUniqueName(),
            gObjectPath: SHAPES_PATH,
            gInterfaceName: SHAPES,
        });

        const cancelled = new Gio.Cancellable();
        cancelled.cancel();
        const counts: unknown[] = [];

        proxy.on("g-properties-changed", () => {
            counts.push(proxy.getCachedProperty("Count")?.deepUnpack());
        });

        expect(() => proxy.getNameOwner()).toThrow(Error);
        await expect(proxy.initAsync(GLib.PRIORITY_DEFAULT, cancelled)).rejects.toThrow(GLib.Error);
        expect(() => proxy.getNameOwner()).toThrow(Error);
        expect(await proxy.initAsync(GLib.PRIORITY_DEFAULT, null)).toBe(true);
        expect(counts).toEqual([3]);
        expect(proxy.getNameOwner()).toBe(service.getUniqueName());
    });

    it("emits signals with packed arguments", async () => {
        const { service, shapes } = await exportShapes();
        const proxy = await shapesProxy(service);
        const moved = once(proxy, "g-signal::Moved");
        shapes.emitSignal("Moved", 4, -2, { speed: new GLib.Variant("d", 0.5) });
        const [, signalName, parameters] = await moved;
        const [x, y, details] = parameters.deepUnpack<"(iia{sv})">();
        expect([signalName, x, y, details.speed?.deepUnpack()]).toEqual(["Moved", 4, -2, 0.5]);
    });

    it("stops waiting for a signal when its AbortSignal aborts", async () => {
        const { service } = await exportShapes();
        const proxy = await shapesProxy(service);
        const controller = new AbortController();
        const moved = once(proxy, "g-signal::Moved", { signal: controller.signal });
        controller.abort();
        await expect(moved).rejects.toBe(controller.signal.reason);
    });

    it("cancels a call through an AbortSignal and ends it at its timeout", async () => {
        const { service } = await exportShapes();
        const proxy = await shapesProxy(service);
        const controller = new AbortController();
        const pending = proxy.Later(5_000, { cancellable: controller.signal });
        controller.abort();
        await expect(pending).rejects.toBe(controller.signal.reason);
        const timedOut = await rejection(proxy.Later(5_000, { timeoutMsec: 20 }));

        expect(timedOut instanceof GLib.Error && timedOut.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT)).toBe(
            true,
        );

        const aborted = AbortSignal.abort();

        await expect(
            Gio.createDBusProxy(await connect(), "com.example.Any", SHAPES_PATH, SHAPES_XML, SHAPES, {
                cancellable: aborted,
            }),
        ).rejects.toBe(aborted.reason);
    });

    it("rejects a reply whose type the XML does not declare", async () => {
        const { service } = await exportShapes();

        const proxy = await Gio.createDBusProxy(
            await connect(),
            service.getUniqueName() ?? "",
            SHAPES_PATH,
            NARROW_XML,
            SHAPES,
        );

        const error = await rejection(proxy.Describe("x"));

        expect(error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.INVALID_ARGUMENT)).toBe(
            true,
        );
    });

    it("follows a well-known name as its owner leaves and returns", async () => {
        const service = await connect();
        disposeAfterTest(exportCounter(service));

        const bus = await Gio.createDBusProxy(
            service,
            "org.freedesktop.DBus",
            "/org/freedesktop/DBus",
            BUS_XML,
            "org.freedesktop.DBus",
            { flags: Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES | Gio.DBusProxyFlags.DO_NOT_CONNECT_SIGNALS },
        );

        const name = `com.example.Owned${process.pid}`;
        const unowned = await Gio.createDBusProxy(await connect(), name, COUNTER_PATH, COUNTER_XML, COUNTER);
        expect([unowned.gNameOwner, unowned.Value]).toEqual([null, null]);
        await expect(bus.RequestName(name, 0)).resolves.toBe(1);
        const proxy = await Gio.createDBusProxy(await connect(), name, COUNTER_PATH, COUNTER_XML, COUNTER);
        await expect(proxy.Increment(2)).resolves.toBe(2);
        expect([proxy.gNameOwner, proxy.Value]).toEqual([service.getUniqueName(), 0]);
        const vanished = once(proxy, "notify::g-name-owner");
        await bus.ReleaseName(name);
        await vanished;
        expect([proxy.gNameOwner, proxy.Value]).toEqual([null, null]);
        await expect(getRemoteError(proxy.Increment(1))).resolves.toBe("org.freedesktop.DBus.Error.ServiceUnknown");
        const returned = once(proxy, "notify::g-name-owner");
        await bus.RequestName(name, 0);
        await returned;
        expect(proxy.gNameOwner).toBe(service.getUniqueName());
        await expect.poll(() => proxy.Value).toBe(2);
        await expect(proxy.Increment(1)).resolves.toBe(3);
    });

    it("serves and calls an object over a peer-to-peer connection", async () => {
        const peers = new Set<Gio.DBusConnection>();

        const client = await connectToPeer((connection) => {
            peers.add(connection);
            disposeAfterTest(exportCounter(connection));
        });

        const proxy = await Gio.createDBusProxy(client, null, COUNTER_PATH, COUNTER_XML, COUNTER);
        expect([proxy.Value, peers.size]).toEqual([0, 1]);
        await expect(proxy.Increment(3)).resolves.toBe(3);
    });

    it("creates an object manager client over a peer-to-peer connection", async () => {
        const manager = Gio.DBusObjectManagerServer.new(COUNTER_PATH);

        cleanups.push(() => {
            manager.setConnection(null);
        });

        const client = await connectToPeer((connection) => {
            manager.setConnection(connection);
        });

        const objects = await Gio.DBusObjectManagerClient.new(
            client,
            Gio.DBusObjectManagerClientFlags.NONE,
            null,
            COUNTER_PATH,
        );

        expect(objects.getObjects()).toEqual([]);
    });

    it("keeps an export alive until it is disposed, then releases the implementation", async () => {
        const service = await connect();
        const client = await connect();
        const finalized: string[] = [];
        const registry = new FinalizationRegistry((label: string) => finalized.push(label));

        const counterImplementation = (label: string) => {
            const implementation = { Increment: (step: number) => step, Value: 0 };
            registry.register(implementation, label);

            return implementation;
        };

        const counterProxy = (path: string) =>
            Gio.createDBusProxy(client, service.getUniqueName() ?? "", path, COUNTER_XML, COUNTER);

        const useOnce = async (): Promise<number> => {
            using _counter = Gio.exportDBusObject(
                service,
                COUNTER_PATH,
                COUNTER_XML,
                COUNTER,
                counterImplementation("disposed"),
            );

            const proxy = await counterProxy(COUNTER_PATH);
            const value = await proxy.Increment(1);

            return value;
        };

        Gio.exportDBusObject(service, "/com/example/Kept", COUNTER_XML, COUNTER, counterImplementation("kept"));
        await expect(useOnce()).resolves.toBe(1);
        expect(await collectUntil(() => finalized.includes("disposed"))).toBe(true);
        expect(finalized).toEqual(["disposed"]);
        await expect((await counterProxy("/com/example/Kept")).Increment(5)).resolves.toBe(5);
        const gone = await counterProxy(COUNTER_PATH);
        await expect(getRemoteError(gone.Increment(1))).resolves.toBe("org.freedesktop.DBus.Error.UnknownMethod");
        disposeAfterTest(exportCounter(service));
        await expect(gone.Increment(4)).resolves.toBe(4);
    });

    it("reports a property its XML declares to be only invalidated without the value", async () => {
        const service = await connect();
        const client = await connect();
        const busName = service.getUniqueName();

        const playlist = Gio.exportDBusObject(service, "/a", PLAYLIST_XML, "com.example.Playlist", {
            Tracks: ["first", "second"],
            Title: "Mix",
        });

        const queue = Gio.exportDBusObject(service, "/a", PLAYLIST_XML, "com.example.Queue", { Next: "third" });
        disposeAfterTest(playlist);
        disposeAfterTest(queue);
        const playlistProxy = await Gio.createDBusProxy(client, busName, "/a", PLAYLIST_XML, "com.example.Playlist");
        const queueProxy = await Gio.createDBusProxy(client, busName, "/a", PLAYLIST_XML, "com.example.Queue");

        const nextChange = async (proxy: Gio.DBusProxy) => {
            const [properties, invalidated] = await once(proxy, "g-properties-changed");

            return [properties.recursiveUnpack(), invalidated];
        };

        const tracks = nextChange(playlistProxy);
        playlist.emitPropertyChanged("Tracks");
        await expect(tracks).resolves.toEqual([{}, ["Tracks"]]);
        const title = nextChange(playlistProxy);
        playlist.emitPropertyChanged("Title");
        await expect(title).resolves.toEqual([{ Title: "Mix" }, []]);
        const next = nextChange(queueProxy);
        queue.emitPropertyChanged("Next");
        await expect(next).resolves.toEqual([{}, ["Next"]]);
    });

    it("refuses a second export of the interface at the same path", async () => {
        const service = await connect();
        disposeAfterTest(exportCounter(service));
        expect(() => exportCounter(service)).toThrow(GLib.Error);
    });

    it("exports several objects and interfaces of the same XML", async () => {
        const service = await connect();
        const client = await connect();

        const xml = `<node>
            <interface name="com.example.Named"><property name="Name" type="s" access="read"/></interface>
            <interface name="com.example.Sized"><property name="Size" type="u" access="read"/></interface>
        </node>`;

        const nameAt = async (path: string) =>
            (await Gio.createDBusProxy(client, service.getUniqueName(), path, xml, "com.example.Named")).Name;

        disposeAfterTest(Gio.exportDBusObject(service, "/a", xml, "com.example.Sized", { Size: 5 }));
        disposeAfterTest(Gio.exportDBusObject(service, "/a", xml, "com.example.Named", { Name: "first" }));
        const second = Gio.exportDBusObject(service, "/b", xml, "com.example.Named", { Name: "second" });
        const sized = await Gio.createDBusProxy(client, service.getUniqueName(), "/a", xml, "com.example.Sized");
        expect([await nameAt("/a"), await nameAt("/b"), sized.Size]).toEqual(["first", "second", 5]);
        second[Symbol.dispose]();
        expect([await nameAt("/a"), await nameAt("/b")]).toEqual(["first", null]);
    });

    it("replaces the implementation and reports the values that differ in one signal", async () => {
        const service = await connect();

        const createDeck = (title: string, position: number, tracks = ["first"]) => ({
            Describe: () => title,
            Title: title,
            Tracks: tracks,
            Artwork: `${title}.png`,
            Position: position,
            Identity: `Deck ${position}`,
        });

        const deck = Gio.exportDBusObject(service, "/a", DECK_XML, "com.example.Deck", createDeck("Mix", 1));
        disposeAfterTest(deck);

        const proxy = await Gio.createDBusProxy(
            await connect(),
            service.getUniqueName(),
            "/a",
            DECK_XML,
            "com.example.Deck",
        );

        const changes: unknown[] = [];

        proxy.connect("g-properties-changed", (changed, invalidated) => {
            changes.push([changed.recursiveUnpack(), invalidated]);
        });

        deck.setImplementation(createDeck("Mix", 2));
        deck.setImplementation(createDeck("Live", 3));
        deck.setImplementation(createDeck("Live", 3, ["first", "second"]));
        const untyped: Gio.DBusExportedObject = deck;

        expect(() => {
            untyped.setImplementation({ ...createDeck("Refused", 4), Tracks: 5 });
        }).toThrow(TypeError);

        expect(() => {
            untyped.setImplementation({ Title: "Refused" });
        }).toThrow(TypeError);

        await expect(proxy.Describe()).resolves.toBe("Live");

        expect(changes).toEqual([
            [{ Title: "Live" }, ["Artwork"]],
            [{ Tracks: ["first", "second"] }, []],
        ]);
    });

    it("compares a replaced implementation with the values reported one at a time", async () => {
        const service = await connect();

        const createDeck = (title: string) => ({
            Describe: () => title,
            Title: title,
            Tracks: [],
            Artwork: title,
            Position: 1,
            Identity: "Deck",
        });

        const deck = Gio.exportDBusObject(service, "/a", DECK_XML, "com.example.Deck", createDeck("Mix"));
        disposeAfterTest(deck);

        const proxy = await Gio.createDBusProxy(
            await connect(),
            service.getUniqueName(),
            "/a",
            DECK_XML,
            "com.example.Deck",
        );

        const changes: unknown[] = [];

        proxy.connect("g-properties-changed", (changed, invalidated) => {
            changes.push([changed.recursiveUnpack(), invalidated]);
        });

        const live = createDeck("Mix");
        deck.setImplementation(live);
        live.Title = "Live";
        live.Artwork = "Live";
        deck.emitPropertyChanged("Title");
        deck.emitPropertyChanged("Artwork");
        deck.setImplementation(createDeck("Mix"));
        await expect(proxy.Describe()).resolves.toBe("Mix");

        expect(changes).toEqual([
            [{ Title: "Live" }, []],
            [{}, ["Artwork"]],
            [{ Title: "Mix" }, ["Artwork"]],
        ]);
    });

    it("rejects malformed XML, a missing interface, an invalid path and an incomplete implementation", async () => {
        const service = await connect();
        const xml: string = COUNTER_XML;

        const exportWith = (source: string, name: string, path: string, implementation: object) => () =>
            Gio.exportDBusObject(service, path, source, name, implementation);

        const complete = { Increment: (step: number) => step, Value: 0 };
        expect(exportWith("<node><interface", COUNTER, COUNTER_PATH, complete)).toThrow(GLib.Error);
        expect(exportWith(xml, "com.example.Missing", COUNTER_PATH, complete)).toThrow(Error);
        expect(exportWith(xml, COUNTER, "relative/path", complete)).toThrow(TypeError);
        expect(exportWith(xml, COUNTER, COUNTER_PATH, { Value: 0 })).toThrow(TypeError);
        expect(exportWith(xml, COUNTER, COUNTER_PATH, { Increment: 1, Value: 0 })).toThrow(TypeError);
        expect(exportWith(xml, COUNTER, COUNTER_PATH, { Increment: (step: number) => step })).toThrow(TypeError);

        expect(
            exportWith(SHAPES_XML, SHAPES, SHAPES_PATH, {
                ...complete,
                Ping() {},
                Echo() {},
                Describe() {},
                Later() {},
                Fail() {},
                Sender() {},
                Measure() {},
                Open() {},
                Count: 0,
                get Title() {
                    return "";
                },
                Secret: "",
            }),
        ).toThrow(TypeError);
    });

    it("rejects malformed XML, a missing interface, an invalid name or path and a hidden proxy member", async () => {
        const client = await connect();
        const xml: string = COUNTER_XML;

        const create = (source: string, name: string, path: string, interfaceName: string) =>
            Gio.createDBusProxy(client, name, path, source, interfaceName);

        const hiding = `<node><interface name="${COUNTER}"><method name="call"/></interface></node>`;
        await expect(create("<node><interface", COUNTER, COUNTER_PATH, COUNTER)).rejects.toThrow(GLib.Error);
        await expect(create(xml, COUNTER, COUNTER_PATH, "com.example.Missing")).rejects.toThrow(Error);
        await expect(create(xml, "not a name", COUNTER_PATH, COUNTER)).rejects.toThrow(TypeError);
        await expect(create(xml, COUNTER, "relative/path", COUNTER)).rejects.toThrow(TypeError);
        await expect(create(hiding, COUNTER, COUNTER_PATH, COUNTER)).rejects.toThrow(TypeError);
    });

    it("rejects a bus name or interface name that GDBus would refuse without answering", async () => {
        const connection = await connect();
        const invalidXml = `<node><interface name="counter"><method name="Increment"/></interface></node>`;
        const criticals = observeGioCriticals();

        const proxies = [
            Gio.createDBusProxy(connection, null, COUNTER_PATH, COUNTER_XML, COUNTER),
            Gio.createDBusProxy(connection, connection.getUniqueName(), COUNTER_PATH, invalidXml, "counter"),
        ];

        await Promise.all(proxies.map((proxy) => expect(immediately(proxy)).rejects.toThrow(TypeError)));
        expect(criticals).toEqual([]);
    });

    it("rejects a method name or timeout that GDBus would refuse without answering", async () => {
        const connection = await connect();
        const name = connection.getUniqueName();
        const options = { flags: Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES };
        const counter = await Gio.createDBusProxy(connection, name, COUNTER_PATH, COUNTER_XML, COUNTER, options);
        const shapes = await Gio.createDBusProxy(connection, name, SHAPES_PATH, SHAPES_XML, SHAPES, options);
        const invalidXml = `<node><interface name="${COUNTER}"><method name="not-a-method"/></interface></node>`;
        const invalid = await Gio.createDBusProxy(connection, name, COUNTER_PATH, invalidXml, COUNTER, options);
        const criticals = observeGioCriticals();

        const calls = [
            counter.Increment(1, { timeoutMsec: -2 }),
            shapes.getRemoteProperty("Title", { timeoutMsec: -2 }),
            shapes.setRemoteProperty("Title", "second", { timeoutMsec: -2 }),
            invalid["not-a-method"](),
        ];

        await Promise.all(calls.map((call) => expect(immediately(call)).rejects.toThrow(TypeError)));
        expect(criticals).toEqual([]);
    });

    it("refuses to export an interface name that GDBus would refuse", async () => {
        const service = await connect();
        const invalidXml = `<node><interface name="counter"><method name="Increment"/></interface></node>`;
        const criticals = observeGioCriticals();

        expect(() => Gio.exportDBusObject(service, COUNTER_PATH, invalidXml, "counter", { Increment() {} })).toThrow(
            TypeError,
        );

        expect(criticals).toEqual([]);
    });

    it("serves a client in another process", async () => {
        const service = await connect();
        let value = 0;

        const counter = Gio.exportDBusObject(service, COUNTER_PATH, COUNTER_XML, COUNTER, {
            Increment(step) {
                value += step;
                counter.emitPropertyChanged("Value");

                return value;
            },
            get Value() {
                return value;
            },
        });

        disposeAfterTest(counter);

        const { stdout } = await promisify(execFile)(
            process.execPath,
            ["--import", TSX_LOADER, CLIENT_FIXTURE, service.getUniqueName() ?? ""],
            { timeout: 30_000 },
        );

        expect(JSON.parse(stdout)).toEqual({ value: 4, cached: 4 });
    });

    it("serves a property and a method that come from generic calls with callbacks", async () => {
        const service = await connect();
        const derive = <T,>(previous: unknown, next: (previous: T) => T): T => next(previous as T);
        const keep = <T,>(value: T): T => value;

        disposeAfterTest(
            Gio.exportDBusObject(service, COUNTER_PATH, COUNTER_XML, COUNTER, {
                Increment: keep((step) => step + 1),
                Value: derive(2, (previous) => previous * 2),
            }),
        );

        const proxy = await Gio.createDBusProxy(
            await connect(),
            service.getUniqueName(),
            COUNTER_PATH,
            COUNTER_XML,
            COUNTER,
        );

        await expect(proxy.Increment(3)).resolves.toBe(4);
        expect(proxy.Value).toBe(4);
    });

    it("types the members of non-literal XML loosely", async () => {
        const service = await connect();
        const xml: string = COUNTER_XML;
        const interfaceName: string = COUNTER;

        disposeAfterTest(
            Gio.exportDBusObject(service, COUNTER_PATH, xml, interfaceName, {
                Increment: (step: number) => step,
                Value: 0,
            }),
        );

        const proxy = await Gio.createDBusProxy(
            await connect(),
            service.getUniqueName() ?? "",
            COUNTER_PATH,
            xml,
            interfaceName,
        );

        const increment = proxy.Increment;
        expectTypeOf(increment).toBeUnknown();
        expect(typeof increment === "function" ? await Reflect.apply(increment, proxy, [3]) : null).toBe(3);
        expectTypeOf<Gio.DBusInterfaceName<typeof xml>>().toEqualTypeOf<string>();
        expectTypeOf<Gio.DBusInterfaceName<typeof SHAPES_XML>>().toEqualTypeOf<"com.example.Shapes">();
        expectTypeOf<{ Value: number }>().not.toExtend<Gio.DBusImplementation<typeof COUNTER_XML, typeof COUNTER>>();

        expectTypeOf<{ Increment: (step: number) => number; Value: number }>().toExtend<
            Gio.DBusImplementation<typeof COUNTER_XML, typeof COUNTER>
        >();

        expectTypeOf<{ Increment: (step: string) => number; Value: number }>().not.toExtend<
            Gio.DBusImplementation<typeof COUNTER_XML, typeof COUNTER>
        >();
    });
});

describe("DBusConnection.addFilter", () => {
    it("lets messages through while a synchronous call keeps the filter from running", async () => {
        const connection = await connect();
        const filter = connection.addFilter(() => null);

        onTestFinished(() => {
            connection.removeFilter(filter);
        });

        const reply = connection.callSync(
            "org.freedesktop.DBus",
            "/org/freedesktop/DBus",
            "org.freedesktop.DBus",
            "GetId",
            null,
            null,
            Gio.DBusCallFlags.NONE,
            2000,
            null,
        );

        expect(reply.deepUnpack()).toHaveLength(1);
    });
});

describe("D-Bus proxy and object manager constructors", () => {
    it("throw for a bus name GIO refuses instead of returning null", async () => {
        const connection = await connect();
        const proxyFlags = Gio.DBusProxyFlags.NONE;
        const managerFlags = Gio.DBusObjectManagerClientFlags.NONE;
        const handlerId = GLib.logSetHandler("GLib-GIO", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {});

        onTestFinished(() => {
            GLib.logRemoveHandler("GLib-GIO", handlerId);
        });

        expect(() =>
            Gio.DBusProxy.newSync(connection, proxyFlags, null, "not a name", COUNTER_PATH, COUNTER, null),
        ).toThrow(Error);

        expect(() =>
            Gio.DBusProxy.newForBusSync(
                Gio.BusType.SESSION,
                proxyFlags,
                null,
                "not a name",
                COUNTER_PATH,
                COUNTER,
                null,
            ),
        ).toThrow(Error);

        expect(() =>
            Gio.DBusObjectManagerClient.newSync(connection, managerFlags, "not a name", COUNTER_PATH, null, null),
        ).toThrow(Error);

        expect(() =>
            Gio.DBusObjectManagerClient.newForBusSync(
                Gio.BusType.SESSION,
                managerFlags,
                "not a name",
                COUNTER_PATH,
                null,
                null,
            ),
        ).toThrow(Error);
    });
});

describe.skipIf(future.v3ClosedReplyDescriptors)("the descriptors an exported method returns", () => {
    it("sends a list again and warns", async () => {
        const fdList = Gio.UnixFDList.newFromArray([openSync(THIS_FILE, "r")]);
        const proxy = await exportLocks(() => [0, fdList]);
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await proxy.Take();
        expect(stderr).not.toHaveBeenCalled();
        const [, received] = await proxy.Take();
        expect(received?.getLength()).toBe(1);
        expect(stderr).toHaveBeenCalled();
    });
});

describe.runIf(future.v3ClosedReplyDescriptors)(
    "the descriptors an exported method returns (future.v3ClosedReplyDescriptors)",
    () => {
        it("closes them once the client has them", async () => {
            const { openWriter, writersClosed } = openFifo();
            const proxy = await exportLocks(() => [0, openWriter()]);
            const replies = await Promise.all(Array.from({ length: 20 }, () => proxy.Take()));

            for (const [, received] of replies) {
                expect(received?.getLength()).toBe(1);
                closeDescriptors(received);
            }

            await writersClosed;
        });

        it("closes them when the value does not fit the signature", async () => {
            const { openWriter, writersClosed } = openFifo();
            const proxy = await exportLocks(() => ["first", openWriter()]);
            await expect(getRemoteError(proxy.Take())).resolves.toBe(FAILED);
            await writersClosed;
        });

        it("closes them when the connection closed before the reply", async () => {
            const { openWriter, writersClosed } = openFifo();
            const service = await openConnection();

            disposeAfterTest(
                Gio.exportDBusObject(service, LOCKS_PATH, LOCKS_XML, LOCKS, {
                    async Take() {
                        await service.close();

                        return [0, openWriter()];
                    },
                }),
            );

            const proxy = await Gio.createDBusProxy(
                await connect(),
                service.getUniqueName(),
                LOCKS_PATH,
                LOCKS_XML,
                LOCKS,
            );

            await expect(getRemoteError(proxy.Take())).resolves.toBe("org.freedesktop.DBus.Error.NoReply");
            await writersClosed;
        });
    },
);
