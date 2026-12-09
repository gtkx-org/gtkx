import * as GObject from "@gtkx/gi/gobject";
import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-transfer-overrides-"));
const library = join(directory, "libgtkx-metadata-find.so");
const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "glib-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/metadata-find.c"),
    "-o",
    library,
    ...compileFlags,
]);
writeFileSync(
    join(directory, "Wp-0.5.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <namespace name="Wp" version="0.5" shared-library="${library}" c:identifier-prefixes="Wp" c:symbol-prefixes="wp">
         <function name="metadata_find" c:identifier="wp_metadata_find">
           <return-value transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></return-value>
           <parameters>
             <parameter name="key" transfer-ownership="none"><type name="utf8" c:type="const gchar*"/></parameter>
             <parameter name="type" direction="out" caller-allocates="0" transfer-ownership="full" optional="1"
               allow-none="1"><type name="utf8" c:type="const gchar**"/></parameter>
           </parameters>
         </function>
       </namespace>
     </repository>`,
);
const linkDir = join(directory, "link");
await runCodegen({
    libraries: ["Wp-0.5"],
    girPath: [directory],
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});
const Wp = (await import(join(linkDir, "wp", "index.js"))) as { metadataFind: (key: string) => [string, string] };
afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("borrows the type name of a WirePlumber metadata entry, which the metadata keeps", () => {
    const entry = ['{"name":"studio-monitors"}', "Spa:String:JSON"];

    expect([Wp.metadataFind("default.audio.sink"), Wp.metadataFind("default.audio.sink")]).toEqual([entry, entry]);
});

test("gives a string value its own copy of each string it takes ownership of", () => {
    const value = new GObject.Value();
    value.init(GObject.TYPE_STRING);
    value.setStringTakeOwnership("first");
    value.setStringTakeOwnership("second");

    expect(value.getString()).toBe("second");
    value.unset();
});
