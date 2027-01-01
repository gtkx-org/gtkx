import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const storage = new AsyncLocalStorage<string>();

test("a source runs its callback with the async context of the call that added it", async () => {
    const seen: (string | undefined)[] = [];
    const ran = Promise.withResolvers<undefined>();

    storage.run("source", () =>
        GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, 1, () => {
            seen.push(storage.getStore());

            if (seen.length < 2) {
                return GLib.SOURCE_CONTINUE;
            }

            ran.resolve(undefined);

            return GLib.SOURCE_REMOVE;
        }),
    );

    await storage.run("waiting", () => ran.promise);
    expect(seen).toEqual(["source", "source"]);
});

test("copyAsync reports its progress with the async context of the call", async () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-async-context-"));
    writeFileSync(join(directory.path, "source"), "GTKX");
    const source = Gio.File.newForPath(join(directory.path, "source"));
    const target = Gio.File.newForPath(join(directory.path, "target"));
    const seen = new Set<string | undefined>();

    await storage.run("copy", () =>
        source.copyAsync(target, Gio.FileCopyFlags.NONE, GLib.PRIORITY_DEFAULT, null, () => {
            seen.add(storage.getStore());
        }),
    );

    expect([...seen]).toEqual(["copy"]);
});

test("a signal handler runs with the async context of the emission", () => {
    const action = new Gio.SimpleAction({ name: "save" });
    const seen: (string | undefined)[] = [];

    storage.run("connected", () => {
        action.on("activate", () => {
            seen.push(storage.getStore());
        });

        GObject.signalConnectClosure(
            action,
            "activate",
            () => {
                seen.push(storage.getStore());
            },
            false,
        );
    });

    action.activate(null);
    storage.run("emitted", () => action.activate(null));
    expect(seen).toEqual([undefined, undefined, "emitted", "emitted"]);
});
