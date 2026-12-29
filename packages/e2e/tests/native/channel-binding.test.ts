import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { resolveGirPath, runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-channel-binding-"));
const library = join(directory, "libgtkx-channel-binding.so");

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
    join(import.meta.dirname, "fixtures/channel-binding.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "GtkxBinding-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <include name="GLib" version="2.0"/>
       <namespace name="GtkxBinding" version="1.0" shared-library="${library}" c:identifier-prefixes="Gtkx"
         c:symbol-prefixes="gtkx">
         <function name="binding_get_data" c:identifier="gtkx_binding_get_data" throws="1">
           <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
           <parameters>
             <parameter name="length" transfer-ownership="none"><type name="guint" c:type="guint"/></parameter>
             <parameter name="data" direction="out" caller-allocates="1" transfer-ownership="none" optional="1"
               allow-none="1">
               <array name="GLib.ByteArray" c:type="GByteArray*"><type name="guint8" c:type="guint8"/></array>
             </parameter>
           </parameters>
         </function>
         <function name="tls_connection_get_channel_binding_data"
           c:identifier="g_tls_connection_get_channel_binding_data" throws="1">
           <return-value transfer-ownership="none"><type name="gboolean" c:type="gboolean"/></return-value>
           <parameters>
             <parameter name="length" transfer-ownership="none"><type name="guint" c:type="guint"/></parameter>
             <parameter name="data" direction="out" caller-allocates="0" transfer-ownership="none" optional="1"
               allow-none="1">
               <array name="GLib.ByteArray" c:type="GByteArray*"><type name="guint8" c:type="guint8"/></array>
             </parameter>
           </parameters>
         </function>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["GtkxBinding-1.0"],
    girPath: resolveGirPath([directory], directory),
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const GtkxBinding = (await import(join(linkDir, "gtkxbinding", "index.js"))) as {
    bindingGetData: (length: number) => [boolean, Uint8Array];
    tlsConnectionGetChannelBindingData: (length: number) => [boolean, Uint8Array];
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("a byte array the callee leaves empty reads as no bytes", () => {
    expect(GtkxBinding.bindingGetData(0)).toEqual([true, new Uint8Array()]);
});

test("a byte array the callee appends to returns its bytes and is freed", () => {
    const bytes = Uint8Array.from({ length: 300 }, (_, index) => index % 251);
    expect(GtkxBinding.bindingGetData(300)).toEqual([true, bytes]);
});

test("a byte array the callee appends to before it fails is freed when the call throws", () => {
    expect(() => GtkxBinding.bindingGetData(2048)).toThrow();
});

test("channel binding data that GIR says the callee allocates returns its bytes", () => {
    expect(GtkxBinding.tlsConnectionGetChannelBindingData(3)).toEqual([true, Uint8Array.of(0, 1, 2)]);
});
