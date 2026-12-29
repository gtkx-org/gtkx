import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-relation-paths-"));
const library = join(directory, "libgtkx-relation-paths.so");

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
    join(import.meta.dirname, "fixtures/relation-paths.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "GtkxPaths-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <namespace name="GtkxPaths" version="1.0" shared-library="${library}" c:identifier-prefixes="Gtkx"
         c:symbol-prefixes="gtkx">
         <function name="paths_find" c:identifier="gtkx_paths_find">
           <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
           <parameters>
             <parameter name="first" transfer-ownership="none"><type name="guint" c:type="guint"/></parameter>
             <parameter name="second" transfer-ownership="none"><type name="guint" c:type="guint"/></parameter>
             <parameter name="relations_path" direction="out" caller-allocates="1" transfer-ownership="full"
               nullable="1">
               <array zero-terminated="0" name="GLib.Array" c:type="GArray**"><type name="gint"/></array>
             </parameter>
           </parameters>
         </function>
         <function name="paths_cleared_ids" c:identifier="gtkx_paths_cleared_ids">
           <return-value transfer-ownership="none"><type name="guint" c:type="guint"/></return-value>
         </function>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["GtkxPaths-1.0"],
    girPath: [directory],
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const GtkxPaths = (await import(join(linkDir, "gtkxpaths", "index.js"))) as {
    pathsFind: (first: number, second: number) => [boolean, number[]];
    pathsClearedIds: () => number;
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("a path the callee allocates through a GArray** returns its ids and is freed", () => {
    const cleared = GtkxPaths.pathsClearedIds();
    expect(GtkxPaths.pathsFind(0, 1)).toEqual([true, [0, 1]]);
    expect(GtkxPaths.pathsClearedIds() - cleared).toBe(2);
});

test("a path the callee leaves unset reads as empty", () => {
    expect(GtkxPaths.pathsFind(1, 1)).toEqual([false, []]);
});
