import runtimeManifest from "@gtkx/runtime/package.json" with { type: "json" };
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { runCodegen } from "../../../codegen/src/index.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-output-buffers-"));
const library = join(directory, "libgtkx-jpeg-bit-writer.so");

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
    join(import.meta.dirname, "fixtures/jpeg-bit-writer.c"),
    "-o",
    library,
    ...compileFlags,
]);

writeFileSync(
    join(directory, "GstCodecParsers-1.0.gir"),
    `<?xml version="1.0"?>
     <repository version="1.2" xmlns="http://www.gtk.org/introspection/core/1.0"
       xmlns:c="http://www.gtk.org/introspection/c/1.0">
       <namespace name="GstCodecParsers" version="1.0" shared-library="${library}" c:identifier-prefixes="Gst"
         c:symbol-prefixes="gst">
         <function name="jpeg_bit_writer_restart_interval" c:identifier="gst_jpeg_bit_writer_restart_interval">
           <return-value transfer-ownership="none"><type name="gint" c:type="gint"/></return-value>
           <parameters>
             <parameter name="interval" transfer-ownership="none"><type name="guint16" c:type="guint16"/></parameter>
             <parameter name="data" direction="out" caller-allocates="0" transfer-ownership="full">
               <type name="guint8" c:type="guint8*"/>
             </parameter>
             <parameter name="size" direction="inout" caller-allocates="0" transfer-ownership="full">
               <type name="guint" c:type="guint*"/>
             </parameter>
           </parameters>
         </function>
       </namespace>
     </repository>`,
);

const linkDir = join(directory, "link");

await runCodegen({
    libraries: ["GstCodecParsers-1.0"],
    girPath: [directory],
    gi: { storeDir: join(directory, "store"), linkDir, version: runtimeManifest.version },
});

const GstCodecParsers = (await import(join(linkDir, "gstcodecparsers", "index.js"))) as {
    jpegBitWriterRestartInterval: (interval: number, size: number) => [number, Uint8Array, number];
};

afterAll(() => rmSync(directory, { recursive: true, force: true }));

test("a bit writer fills a buffer of the capacity the caller passes and returns the bytes it wrote", () => {
    const [result, data, size] = GstCodecParsers.jpegBitWriterRestartInterval(0x0102, 64);
    expect([result, [...data], size]).toEqual([0, [0xff, 0xdd, 0x00, 0x04, 0x01, 0x02], 6]);
});

test("a bit writer whose output exceeds the capacity returns an empty buffer", () => {
    const [result, data, size] = GstCodecParsers.jpegBitWriterRestartInterval(8, 5);
    expect([result, [...data], size]).toEqual([2, [], 0]);
});
