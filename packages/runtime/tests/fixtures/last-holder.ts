import * as Gio from "@gtkx/gi/gio";
import { keepAlive } from "@gtkx/runtime";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const directory = mkdtempSync(join(tmpdir(), "gtkx-last-holder-"));
process.once("exit", () => rmSync(directory, { recursive: true }));

const ignorePeers = async (): Promise<void> => {
    const path = join(directory, "peers");
    const service = Gio.SocketService.new();
    let peers = 0;
    service.addAddress(
        Gio.UnixSocketAddress.new(path),
        Gio.SocketType.STREAM,
        Gio.SocketProtocol.DEFAULT,
        null,
    );
    service.connect("incoming", (connection) => {
        if (++peers === 1) {
            connection.on("notify::closed", () => undefined);
        }

        return true;
    });
    await Promise.all([1, 2].map(() => once(createConnection(path).resume(), "close")));
    service.stop();
};

const refusePeer = async (): Promise<void> => {
    const address = `unix:path=${join(directory, "bus")}`;
    const observer = Gio.DBusAuthObserver.new();
    observer.connect("authorize-authenticated-peer", () => false);
    const server = Gio.DBusServer.newSync(
        address,
        Gio.DBusServerFlags.NONE,
        Gio.dbusGenerateGuid(),
        observer,
        null,
    );
    server.start();
    await Gio.DBusConnection.newForAddress(address, Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT, null).then(
        () => {
            throw new Error("The server accepted the peer");
        },
        () => undefined,
    );
    server.stop();
};

keepAlive(true);
await (process.argv[2] === "refused" ? refusePeer() : ignorePeers());
process.stdout.write("CLOSED");
process.exit();
