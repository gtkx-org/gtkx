import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Soup from "@gtkx/gi/soup";
import { registerClass, withSignals } from "@gtkx/runtime";
import { expect, test } from "vitest";
import { getThrownStack } from "./helpers/thrown-stack.js";

const bytes = (stream: Gio.InputStream): Promise<number[]> =>
    stream.readBytesAsync(8, GLib.PRIORITY_DEFAULT).then((read) => [...(read.getData() ?? [])]);

test("refuses a subclass of a class that requires a virtual function JavaScript cannot implement", () => {
    class Skeleton extends Gio.DBusInterfaceSkeleton {
        protected override vfuncFlush(): void {}
    }

    class ControlMessage extends Gio.SocketControlMessage {
        protected override vfuncGetSize(): number {
            return 0;
        }
    }

    class Address extends Gio.SocketAddress {
        protected override vfuncGetNativeSize(): number {
            return 0;
        }
    }

    class Stream extends Gio.InputStream {
        protected override vfuncSkip(): number {
            return 0;
        }
    }

    class Auth extends Soup.Auth {
        protected override vfuncIsReady(): boolean {
            return true;
        }
    }

    class CountingAddress extends withSignals(Gio.SocketAddress, { counted: {} }) {}
    // @ts-expect-error JavaScript cannot implement get_vtable
    expect(() => registerClass(Skeleton, { typeName: "GtkxRequiredSkeleton" })).toThrow(TypeError);
    // @ts-expect-error JavaScript can implement neither serialize nor deserialize
    expect(() => registerClass(ControlMessage, { typeName: "GtkxRequiredControlMessage" })).toThrow(TypeError);
    // @ts-expect-error JavaScript cannot implement to_native
    expect(() => registerClass(Address, { typeName: "GtkxRequiredAddress" })).toThrow(TypeError);
    // @ts-expect-error JavaScript cannot implement read_fn
    expect(() => registerClass(Stream, { typeName: "GtkxRequiredStream" })).toThrow(TypeError);
    // @ts-expect-error JavaScript cannot implement update
    expect(() => registerClass(Auth, { typeName: "GtkxRequiredAuth" })).toThrow(TypeError);
    // @ts-expect-error JavaScript cannot implement to_native
    expect(() => registerClass(CountingAddress, { typeName: "GtkxRequiredCountingAddress" })).toThrow(TypeError);
});

test("refuses a subclass of a class that inherits the required virtual function without implementing it", () => {
    class FileStream extends Gio.FileInputStream {}
    expect(() => registerClass(FileStream, { typeName: "GtkxRequiredFileStream" })).toThrow(TypeError);
});

test("registers a subclass of a class that implements what its library requires", async () => {
    const Address = registerClass(class Address extends Gio.InetSocketAddress {}, { typeName: "GtkxFilledAddress" });

    const Message = registerClass(class Message extends Gio.UnixCredentialsMessage {}, {
        typeName: "GtkxFilledMessage",
    });

    const Stream = registerClass(class Stream extends Gio.FilterInputStream {}, { typeName: "GtkxFilledStream" });
    const Nested = registerClass(class Nested extends Stream {}, { typeName: "GtkxFilledNestedStream" });
    const baseStream = Gio.MemoryInputStream.newFromBytes(new GLib.Bytes([1, 2, 3]));
    const address = new Address({ address: Gio.InetAddress.newLoopback(Gio.SocketFamily.IPV4), port: 80 });
    expect(address.getNativeSize()).toBeGreaterThan(0);
    expect(new Message().getSize()).toBeGreaterThan(0);
    expect(await bytes(new Nested({ baseStream }))).toEqual([1, 2, 3]);
});

test("the error of a super call to a virtual function without a parent implementation shows the caller", () => {
    const Task = registerClass(
        class Task extends Gio.Cancellable {
            override vfuncCancelled(): void {
                super.vfuncCancelled();
            }
        },
        { typeName: "GtkxUnimplementedTask" },
    );

    const task = new Task();
    expect(getThrownStack(() => task.vfuncCancelled())).toContain(import.meta.filename);
});
