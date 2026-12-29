import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { MessageChannel } from "node:worker_threads";
import { expect, onTestFinished, test } from "vitest";

const values: [string, () => unknown][] = [
    ["an object a native call returns", () => Gio.File.newForPath("/tmp")],
    ["an object made with new", () => new GObject.Object()],
    ["a boxed value", () => GLib.Bytes.new(new Uint8Array([1, 2, 3]))],
    ["a fundamental instance", () => GObject.paramSpecInt("count", null, null, 0, 10, 0, GObject.ParamFlags.READWRITE)],
    ["an object inside plain data", () => ({ name: "tmp", file: Gio.File.newForPath("/tmp") })],
];

test.each(values)("posting %s to a worker port throws", (_label, create) => {
    const { port1, port2 } = new MessageChannel();

    onTestFinished(() => {
        port1.close();
        port2.close();
    });

    expect(() => {
        port1.postMessage(create());
    }).toThrow();
});
