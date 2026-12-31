import * as GObject from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";
import { cpSync, mkdtempDisposableSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "vitest";

const bindings = realpathSync(fileURLToPath(new URL("../../../node_modules/@gtkx/gi", import.meta.url)));

test("importing a second copy of the generated bindings throws and keeps the first copy's classes", async () => {
    using copy = mkdtempDisposableSync(join(tmpdir(), "gtkx-gi-copy-"));

    for (const entry of [
        "package.json",
        "bootstrap.js",
        "future.js",
        "project-future.json",
        "shared-libraries.js",
        "project-libraries.json",
        "glib",
        "gobject",
    ]) {
        cpSync(join(bindings, entry), join(copy.path, entry), { recursive: true });
    }

    await expect(import(pathToFileURL(join(copy.path, "gobject/index.js")).href)).rejects.toThrow(Error);
    expect(GObject.SignalGroup.new(GObject.Object)).toBeInstanceOf(GObject.SignalGroup);
});

test("registering a second class under a registered GType name throws a TypeError", () => {
    registerClass(class extends GObject.Object {}, { typeName: "GtkxRepeatedName" });
    expect(() => registerClass(class extends GObject.Object {}, { typeName: "GtkxRepeatedName" })).toThrow(TypeError);
    expect(() => registerClass(class extends GObject.Object {}, { typeName: "GObject" })).toThrow(TypeError);
});

test("registering a class that already has a GType throws a TypeError and leaves the class as it was", () => {
    class Repeated extends GObject.Object {}
    registerClass(Repeated, { typeName: "GtkxRepeatedClass" });
    expect(() => registerClass(Repeated, { typeName: "GtkxRepeatedClassAgain" })).toThrow(TypeError);
    expect(() => registerClass(GObject.SignalGroup, { typeName: "GtkxRepeatedSignalGroup" })).toThrow(TypeError);
    expect(GObject.typeNameFromInstance(new Repeated())).toBe("GtkxRepeatedClass");
});
